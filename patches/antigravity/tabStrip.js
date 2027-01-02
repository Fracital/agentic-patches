(() => {
  "use strict";

  const STORAGE_KEY = "agy.tabStrip.v1";
  const TITLE_CACHE_KEY = "agy.tabTitles.v1";
  const PINNED_CACHE_KEY = "agy.tabStrip.pinnedCache.v1";
  const MM_SHARED_TABS_KEY = "agy.tabStrip.sharedTabs.v1";
  const MM_SPAN_STATE_KEY = "agy.tabStrip.mmSpan.v1";
  const MM_SYNC_CHANNEL_NAME = "agy.tabStrip.mmSync.v1";
  const DRAG_STATE_KEY = "agy.tabDrag.v1";
  const SIDEBAR_ORDER_KEY = "agy.sidebarOrder.v1";
  const DRAG_STATE_TTL_MS = 15000;
  const MM_TAB_GAP_PX = 2;
  const MM_NEW_BTN_WIDTH_PX = 29;
  const TITLE_CACHE_MAX = 200;
  const TITLE_FETCH_INTERVAL_MS = 15000;
  const PLACEHOLDER_TITLE_RE = /^Chat [0-9a-f]{4,8}$/i;
  const ROOT_ID = "agy-browser-tabstrip";
  const RESTORE_PILL_ID = "agy-sidebar-restore-pill";
  const CONTEXT_MENU_ID = "agy-sidebar-context-menu";

  const GROUP_COLORS = [
    { id: "blue", hex: "#4285f4" },
    { id: "pink", hex: "#f43f5e" },
    { id: "green", hex: "#34a853" },
    { id: "amber", hex: "#fbbc04" },
    { id: "purple", hex: "#a855f7" },
    { id: "cyan", hex: "#06b6d4" },
    { id: "orange", hex: "#fb923c" },
    { id: "teal", hex: "#14b8a6" },
  ];

  const GROUP_COLOR_BY_ID = Object.create(null);
  const GROUP_COLOR_ID_BY_HEX = Object.create(null);
  for (const entry of GROUP_COLORS) {
    GROUP_COLOR_BY_ID[entry.id] = entry.hex;
    GROUP_COLOR_ID_BY_HEX[entry.hex.toLowerCase()] = entry.id;
  }

  const VALID_POSITIONS = ["top", "left", "right", "bottom"];

  const POSITION_OPTIONS = [
    { id: "top", label: "Top (Browser Tabs)" },
    { id: "left", label: "Vertical Left" },
    { id: "right", label: "Vertical Right" },
    { id: "bottom", label: "Bottom (Browser Tabs)" },
  ];

  const DEFAULT_TAB_STRIP_STATE = {
    position: "top",
    tabBarEnabled: true,
    tabBarPosition: "top",
    sidebarVisible: true,
    sidebarPosition: "left",
    visible: true,
    moveToFrontOnType: false,
    pinnedIds: [],
    tabOrder: [],
    groups: {},
    tabGroupMap: {},
    updatedAt: 0,
  };

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function normalizeId(value) {
    if (value === null || value === undefined) return "";
    return String(value).trim();
  }

  const LIL_XAN_CONV_ID = "cc2d7e88-3b3b-467b-84ff-d5587c44944c";

  function isLilXanTab(tab) {
    if (!tab || typeof tab !== "object") return false;
    const id = normalizeId(tab.id).toLowerCase();
    if (id && id === LIL_XAN_CONV_ID) return true;
    const title = String(tab.title || "").trim();
    return /^lil\s+xan$/i.test(title);
  }

  function isRealTitle(title) {
    if (typeof title !== "string") return false;
    const clean = title.replace(/\s+/g, " ").trim();
    if (!clean) return false;
    if (clean.toLowerCase() === "antigravity") return false;
    if (PLACEHOLDER_TITLE_RE.test(clean)) return false;
    return true;
  }

  function safeKey(value) {
    if (!isPlainObject(value)) return "";
    try {
      return JSON.stringify(value);
    } catch (_err) {
      return String(Date.now());
    }
  }

  function uniqueStringList(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
      const id = normalizeId(item);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function normalizeGroupColor(color, fallback = "blue") {
    const raw = String(color || "").trim().toLowerCase();
    if (GROUP_COLOR_BY_ID[raw]) return raw;
    if (GROUP_COLOR_ID_BY_HEX[raw]) return GROUP_COLOR_ID_BY_HEX[raw];
    const fb = String(fallback || "blue").trim().toLowerCase();
    return GROUP_COLOR_BY_ID[fb] ? fb : "blue";
  }

  function getGroupColorHex(color) {
    const id = normalizeGroupColor(color, "blue");
    return GROUP_COLOR_BY_ID[id] || GROUP_COLORS[0].hex;
  }

  function slugifyGroupId(value) {
    const base = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return base || "group";
  }

  function cloneState(state) {
    const groups = {};
    for (const [gid, g] of Object.entries(state.groups || {})) {
      groups[gid] = {
        id: g.id,
        name: g.name,
        folderPath: g.folderPath,
        color: g.color,
        collapsed: Boolean(g.collapsed),
      };
    }
    return {
      position: state.position,
      tabBarEnabled: Boolean(state.tabBarEnabled),
      tabBarPosition: state.tabBarPosition,
      sidebarVisible: Boolean(state.sidebarVisible),
      sidebarPosition: state.sidebarPosition,
      visible: true,
      moveToFrontOnType: Boolean(state.moveToFrontOnType),
      pinnedIds: [],
      tabOrder: [...(state.tabOrder || [])],
      groups,
      tabGroupMap: { ...(state.tabGroupMap || {}) },
      updatedAt: Number.isFinite(Number(state.updatedAt)) && Number(state.updatedAt) > 0 ? Math.floor(Number(state.updatedAt)) : 0,
    };
  }

  function sanitizeTabStripState(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const rawPos = String(src.position || "").trim().toLowerCase();
    const validLegacyPos = VALID_POSITIONS.includes(rawPos) ? rawPos : "";
    const rawTabBarPos = String(src.tabBarPosition || "").trim().toLowerCase();
    const tabBarPosition =
      rawTabBarPos === "top" || rawTabBarPos === "bottom"
        ? rawTabBarPos
        : validLegacyPos === "top" || validLegacyPos === "bottom"
          ? validLegacyPos
          : DEFAULT_TAB_STRIP_STATE.tabBarPosition;
    const rawSidebarSide = String(src.sidebarPosition || "").trim().toLowerCase();
    const sidebarPosition =
      rawSidebarSide === "left" || rawSidebarSide === "right"
        ? rawSidebarSide
        : validLegacyPos === "left" || validLegacyPos === "right"
          ? validLegacyPos
          : DEFAULT_TAB_STRIP_STATE.sidebarPosition;
    const tabBarEnabled =
      typeof src.tabBarEnabled === "boolean"
        ? src.tabBarEnabled
        : validLegacyPos === "left" || validLegacyPos === "right"
          ? false
          : DEFAULT_TAB_STRIP_STATE.tabBarEnabled;
    const sidebarVisible =
      typeof src.sidebarVisible === "boolean"
        ? src.sidebarVisible
        : DEFAULT_TAB_STRIP_STATE.sidebarVisible;
    const position = tabBarEnabled ? tabBarPosition : sidebarPosition;
    const visible = true;
    const moveToFrontOnType =
      typeof src.moveToFrontOnType === "boolean"
        ? src.moveToFrontOnType
        : DEFAULT_TAB_STRIP_STATE.moveToFrontOnType;
    const pinnedIds = [];
    const tabOrder = uniqueStringList(src.tabOrder);

    const groups = {};
    if (isPlainObject(src.groups)) {
      for (const [rawKey, rawGroup] of Object.entries(src.groups)) {
        if (!isPlainObject(rawGroup)) continue;
        const id = normalizeId(rawGroup.id) || normalizeId(rawKey);
        if (!id) continue;
        const name = String(rawGroup.name || "").trim() || id;
        const folderPath = String(rawGroup.folderPath || "").trim();
        const color = normalizeGroupColor(rawGroup.color, "blue");
        const collapsed = Boolean(rawGroup.collapsed);
        groups[id] = { id, name, folderPath, color, collapsed };
      }
    }

    const tabGroupMap = {};
    if (isPlainObject(src.tabGroupMap)) {
      for (const [rawConvId, rawGroupId] of Object.entries(src.tabGroupMap)) {
        const convId = normalizeId(rawConvId);
        const groupId = normalizeId(rawGroupId);
        if (!convId || !groupId) continue;
        if (!Object.prototype.hasOwnProperty.call(groups, groupId)) continue;
        tabGroupMap[convId] = groupId;
      }
    }

    const updatedAt =
      Number.isFinite(Number(src.updatedAt)) && Number(src.updatedAt) > 0
        ? Math.floor(Number(src.updatedAt))
        : 0;

    return {
      position,
      tabBarEnabled,
      tabBarPosition,
      sidebarVisible,
      sidebarPosition,
      visible,
      moveToFrontOnType,
      pinnedIds,
      tabOrder,
      groups,
      tabGroupMap,
      updatedAt,
    };
  }

  function reorderTabs(tabOrder, draggedId, targetId, placement = "before") {
    const list = uniqueStringList(tabOrder);
    const drag = normalizeId(draggedId);
    const target = normalizeId(targetId);
    if (!drag || !target || drag === target) return list;

    const targetInitialIdx = list.indexOf(target);
    if (targetInitialIdx === -1) {
      if (!list.includes(drag)) list.push(drag);
      return list;
    }

    const withoutDragged = list.filter((id) => id !== drag);
    const targetIdx = withoutDragged.indexOf(target);
    const insertAt = placement === "after" ? targetIdx + 1 : targetIdx;
    withoutDragged.splice(insertAt, 0, drag);
    return withoutDragged;
  }

  function computeTabInsertionIndex(pointerPos, siblingRects, currentIndex, opts = {}) {
    if (!Array.isArray(siblingRects) || siblingRects.length === 0) return 0;
    const count = siblingRects.length;
    const minIndex = Math.max(0, Math.min(count - 1, Number.isFinite(opts.minIndex) ? Math.floor(opts.minIndex) : 0));
    const maxIndex = Math.max(minIndex, Math.min(count - 1, Number.isFinite(opts.maxIndex) ? Math.floor(opts.maxIndex) : count - 1));
    const cur = Math.max(0, Math.min(count - 1, Number.isFinite(currentIndex) ? Math.floor(currentIndex) : 0));
    if (!Number.isFinite(pointerPos)) return Math.max(minIndex, Math.min(maxIndex, cur));

    let targetIndex = 0;
    for (let i = 0; i < count; i += 1) {
      if (i === cur) continue;
      const rect = siblingRects[i];
      if (!rect || !Number.isFinite(rect.start) || !Number.isFinite(rect.size)) continue;
      const midpoint = rect.start + rect.size * 0.5;
      if (pointerPos > midpoint) {
        targetIndex += 1;
      }
    }
    return Math.max(minIndex, Math.min(maxIndex, targetIndex));
  }

  const DRAG_AUTOSCROLL_EDGE_PX = 56;
  const DRAG_AUTOSCROLL_MIN_SPEED_PX = 3;
  const DRAG_AUTOSCROLL_MAX_SPEED_PX = 18;

  function computeDragAutoScrollSpeed(pointerPos, rectStart, rectEnd, curScroll, maxScroll) {
    if (!Number.isFinite(pointerPos) || !Number.isFinite(rectStart) || !Number.isFinite(rectEnd)) return 0;
    const span = rectEnd - rectStart;
    if (span <= 0 || !Number.isFinite(maxScroll) || maxScroll <= 0) return 0;
    const edgeZone = Math.min(DRAG_AUTOSCROLL_EDGE_PX, span * 0.4);
    if (edgeZone <= 0) return 0;
    if (pointerPos < rectStart + edgeZone && curScroll > 0) {
      const ratio = Math.max(0, Math.min(1, (rectStart + edgeZone - pointerPos) / edgeZone));
      return -(DRAG_AUTOSCROLL_MIN_SPEED_PX + (DRAG_AUTOSCROLL_MAX_SPEED_PX - DRAG_AUTOSCROLL_MIN_SPEED_PX) * ratio);
    }
    if (pointerPos > rectEnd - edgeZone && curScroll < maxScroll) {
      const ratio = Math.max(0, Math.min(1, (pointerPos - (rectEnd - edgeZone)) / edgeZone));
      return DRAG_AUTOSCROLL_MIN_SPEED_PX + (DRAG_AUTOSCROLL_MAX_SPEED_PX - DRAG_AUTOSCROLL_MIN_SPEED_PX) * ratio;
    }
    return 0;
  }

  function computeDropIndicatorOffset(siblingRects, targetIndex, pointerPos, containerStart, containerScroll = 0) {
    if (!Array.isArray(siblingRects) || siblingRects.length === 0) return 0;
    const idx = Math.max(0, Math.min(siblingRects.length - 1, Math.floor(targetIndex)));
    const slot = siblingRects[idx];
    if (!slot || !Number.isFinite(slot.start) || !Number.isFinite(slot.size)) return 0;
    const baseStart = Number.isFinite(containerStart) ? containerStart : 0;
    const scroll = Number.isFinite(containerScroll) ? containerScroll : 0;
    const slotMid = slot.start + slot.size * 0.5;
    const atTrailingEnd = idx === siblingRects.length - 1 && Number.isFinite(pointerPos) && pointerPos >= slotMid;
    const edge = atTrailingEnd ? slot.start + slot.size : slot.start;
    return Math.max(0, Math.round(edge - baseStart + scroll));
  }

  function togglePinTab(state) {
    // Custom "Pin Tab" is removed; the browser tab bar mirrors Antigravity's pinned conversations.
    return sanitizeTabStripState(state);
  }

  function assignTabToGroup(state, convId, groupId) {
    const next = sanitizeTabStripState(state);
    const cid = normalizeId(convId);
    if (!cid) return next;
    if (groupId === null || groupId === undefined || normalizeId(groupId) === "") {
      delete next.tabGroupMap[cid];
      return next;
    }
    const gid = normalizeId(groupId);
    if (!Object.prototype.hasOwnProperty.call(next.groups, gid)) {
      return next;
    }
    next.tabGroupMap[cid] = gid;
    return next;
  }

  function createOrUpdateFolderGroup(state, input) {
    const next = sanitizeTabStripState(state);
    const spec = isPlainObject(input) ? input : {};
    const explicitId = normalizeId(spec.id);

    let id = explicitId;
    let existing =
      explicitId && Object.prototype.hasOwnProperty.call(next.groups, explicitId)
        ? next.groups[explicitId]
        : null;

    if (!id) {
      const baseSlug = slugifyGroupId(spec.name || spec.folderPath || "group");
      id = baseSlug;
      let counter = 2;
      while (Object.prototype.hasOwnProperty.call(next.groups, id)) {
        id = `${baseSlug}-${counter}`;
        counter += 1;
      }
      existing = null;
    }

    const hasName = Object.prototype.hasOwnProperty.call(spec, "name");
    const hasFolderPath = Object.prototype.hasOwnProperty.call(spec, "folderPath");
    const hasColor = Object.prototype.hasOwnProperty.call(spec, "color");
    const hasCollapsed = Object.prototype.hasOwnProperty.call(spec, "collapsed");

    const nameRaw = hasName ? String(spec.name || "").trim() : existing ? existing.name : "";
    const name = nameRaw || (existing ? existing.name : id);
    const folderPath = hasFolderPath
      ? String(spec.folderPath || "").trim()
      : existing
        ? existing.folderPath
        : "";
    const color = hasColor
      ? normalizeGroupColor(spec.color, existing ? existing.color : "blue")
      : existing
        ? existing.color
        : "blue";
    const collapsed = hasCollapsed
      ? Boolean(spec.collapsed)
      : existing
        ? Boolean(existing.collapsed)
        : false;

    const group = { id, name, folderPath, color, collapsed };
    next.groups[id] = group;
    return { state: next, group: { ...group } };
  }

  function deleteFolderGroup(state, groupId) {
    const next = sanitizeTabStripState(state);
    const gid = normalizeId(groupId);
    if (!gid || !Object.prototype.hasOwnProperty.call(next.groups, gid)) {
      return next;
    }
    delete next.groups[gid];
    const filteredMap = {};
    for (const [cid, mappedGid] of Object.entries(next.tabGroupMap)) {
      if (mappedGid !== gid) filteredMap[cid] = mappedGid;
    }
    next.tabGroupMap = filteredMap;
    return next;
  }

  function toggleGroupCollapsed(state, groupId) {
    const next = sanitizeTabStripState(state);
    const gid = normalizeId(groupId);
    if (!gid || !Object.prototype.hasOwnProperty.call(next.groups, gid)) {
      return next;
    }
    const existing = next.groups[gid];
    next.groups[gid] = {
      ...existing,
      collapsed: !existing.collapsed,
    };
    return next;
  }

  function buildOrderedTabRenderModel(tabs, state) {
    const cleanState = sanitizeTabStripState(state);
    const rawTabs = Array.isArray(tabs) ? tabs : [];

    const byId = new Map();
    const originalOrder = [];
    for (const tab of rawTabs) {
      if (!isPlainObject(tab)) continue;
      const id = normalizeId(tab.id);
      if (!id || byId.has(id)) continue;
      byId.set(id, { ...tab, id });
      originalOrder.push(id);
    }

    const pinnedSet = new Set();
    const pinned = [];
    for (const pid of cleanState.pinnedIds) {
      if (byId.has(pid) && !pinnedSet.has(pid)) {
        pinnedSet.add(pid);
        pinned.push(byId.get(pid));
      }
    }

    const orderedIds = [];
    const seen = new Set();
    for (const oid of cleanState.tabOrder) {
      if (byId.has(oid) && !seen.has(oid)) {
        seen.add(oid);
        orderedIds.push(oid);
      }
    }
    for (const oid of originalOrder) {
      if (!seen.has(oid)) {
        seen.add(oid);
        orderedIds.push(oid);
      }
    }

    const lilXanIdx = orderedIds.findIndex((id) => isLilXanTab(byId.get(id)));
    if (lilXanIdx > 0) {
      const [lilXanId] = orderedIds.splice(lilXanIdx, 1);
      orderedIds.unshift(lilXanId);
    }

    const entries = [];
    const groupEntryById = new Map();

    for (const id of orderedIds) {
      if (pinnedSet.has(id)) continue;
      const tab = byId.get(id);
      const gid = cleanState.tabGroupMap[id];
      if (gid && Object.prototype.hasOwnProperty.call(cleanState.groups, gid)) {
        let entry = groupEntryById.get(gid);
        if (!entry) {
          entry = {
            kind: "group",
            group: { ...cleanState.groups[gid] },
            tabs: [],
          };
          groupEntryById.set(gid, entry);
          entries.push(entry);
        }
        entry.tabs.push(tab);
      } else {
        entries.push({ kind: "tab", tab });
      }
    }

    return { pinned, entries };
  }

  function estimateTabWidthPx(tab) {
    const titleLen = String(tab?.title || tab?.id || "").trim().length;
    return Math.min(132, Math.max(60, Math.round(titleLen * 6.8 + 34)));
  }

  function orderTabsForSpan(tabs, state) {
    const model = buildOrderedTabRenderModel(tabs, state);
    const ordered = [];
    for (const tab of model.pinned) {
      ordered.push(tab);
    }
    for (const entry of model.entries) {
      if (entry.kind === "group") {
        for (const tab of entry.tabs) {
          ordered.push(tab);
        }
      } else {
        ordered.push(entry.tab);
      }
    }
    return ordered;
  }

  function computeMultiMonitorTabSlice({
    allTabs,
    state,
    windowRole,
    swapMonitors = false,
    leftTrackWidth = 0,
    syncedSplit = null,
    measureTabWidth = null,
  } = {}) {
    const isLeftHalf = swapMonitors ? windowRole === "secondary" : windowRole === "primary";
    const mmSpanSide = isLeftHalf ? "left" : "right";
    const orderedTabs = orderTabsForSpan(allTabs, state);
    const n = orderedTabs.length;
    const tabIdsKey = orderedTabs.map((t) => normalizeId(t.id)).join(",");

    let splitIdx = 0;
    let hasOverflow = false;

    if (n === 0) {
      splitIdx = 0;
      hasOverflow = false;
    } else if (n === 1) {
      // Never duplicate a single tab onto both monitors.
      splitIdx = 1;
      hasOverflow = false;
    } else if (Number(leftTrackWidth) > 0) {
      const trackW = Number(leftTrackWidth);
      const widths = orderedTabs.map((tab) => {
        if (typeof measureTabWidth === "function") {
          const measured = Number(measureTabWidth(tab));
          if (Number.isFinite(measured) && measured > 0) return measured;
        }
        return estimateTabWidthPx(tab);
      });
      let totalW = 0;
      for (let i = 0; i < n; i += 1) {
        totalW += (i > 0 ? MM_TAB_GAP_PX : 0) + widths[i];
      }
      if (totalW + MM_NEW_BTN_WIDTH_PX <= trackW) {
        splitIdx = n;
        hasOverflow = false;
      } else {
        let used = 0;
        let fitted = 0;
        for (let i = 0; i < n; i += 1) {
          const nextUsed = used + (i > 0 ? MM_TAB_GAP_PX : 0) + widths[i];
          if (nextUsed > trackW) break;
          used = nextUsed;
          fitted = i + 1;
        }
        // Keep at least 1 tab on left and spill at least 1 tab to right when '+' cannot fit on left.
        splitIdx = Math.max(1, Math.min(n - 1, fitted));
        hasOverflow = true;
      }
    } else if (
      !isLeftHalf &&
      isPlainObject(syncedSplit) &&
      syncedSplit.tabIdsKey === tabIdsKey &&
      Number.isFinite(Number(syncedSplit.splitIdx))
    ) {
      splitIdx = Math.max(0, Math.min(n, Math.floor(Number(syncedSplit.splitIdx))));
      hasOverflow = splitIdx < n;
    } else {
      splitIdx = Math.ceil(n / 2);
      hasOverflow = splitIdx < n;
    }

    const tabs = isLeftHalf ? orderedTabs.slice(0, splitIdx) : orderedTabs.slice(splitIdx);
    return {
      mmSpanSide,
      isLeftHalf,
      orderedTabs,
      tabs,
      splitIdx,
      hasOverflow,
      tabIdsKey,
    };
  }

  function formatCompactAge(timestampMs, nowMs = Date.now()) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return "";
    const diffMs = Math.max(0, Number(nowMs) - ts);
    const sec = Math.floor(diffMs / 1000);
    if (sec < 60) return "now";
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day}d`;
    const mo = Math.floor(day / 30);
    return `${mo}mo`;
  }

  function extractRowAgeText(row) {
    if (!row || typeof row.querySelectorAll !== "function") return { ageText: "", updatedAt: 0, ageEl: null };
    try {
      const timeEl = row.querySelector?.("time[datetime]");
      if (timeEl) {
        const dt = Date.parse(timeEl.getAttribute?.("datetime") || "");
        if (Number.isFinite(dt) && dt > 0) {
          return { ageText: formatCompactAge(dt), updatedAt: dt, ageEl: timeEl };
        }
      }
      const spans = row.querySelectorAll("span, time, small");
      for (let i = spans.length - 1; i >= 0; i -= 1) {
        const txt = String(spans[i]?.textContent || "").trim();
        if (/^(?:now|\d+[smhdw]|\d+mo)$/i.test(txt)) {
          return { ageText: txt.toLowerCase(), updatedAt: 0, ageEl: spans[i] };
        }
      }
    } catch (_err) {
      // Ignore DOM scan errors in synthetic DOMs.
    }
    return { ageText: "", updatedAt: 0, ageEl: null };
  }

  function extractRowTitleExcluding(row, excludedEl) {
    if (!row) return "";
    if (!excludedEl) return String(row.textContent || "");
    const parts = [];
    const visit = (node) => {
      if (!node || node === excludedEl) return;
      if (node.nodeType === 3) {
        parts.push(String(node.nodeValue ?? node.textContent ?? ""));
        return;
      }
      const kids = node.childNodes;
      if (kids && kids.length > 0) {
        for (let i = 0; i < kids.length; i += 1) visit(kids[i]);
        return;
      }
      const children = node.children;
      if (children && children.length > 0) {
        for (let i = 0; i < children.length; i += 1) visit(children[i]);
        return;
      }
      parts.push(String(node.textContent || ""));
    };
    visit(row);
    const joined = parts.join("").replace(/\s+/g, " ").trim();
    return joined || String(row.textContent || "");
  }

  function stripTrailingAgeFromTitle(title, ageText = "") {
    const clean = String(title || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    const age = String(ageText || "").trim().toLowerCase();
    if (!age || !/^(?:now|\d+[smhdw]|\d+mo)$/i.test(age)) return clean;
    const escaped = age.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Require whitespace before "now" so titles like "snow" are never truncated.
    const suffixRe =
      age === "now"
        ? new RegExp(`\\s+${escaped}$`, "i")
        : new RegExp(`(?:\\s+|(?<=[^\\s\\d]))${escaped}$`, "i");
    const stripped = clean.replace(suffixRe, "").trim();
    return stripped || clean;
  }

  function createBrowserController() {
    const SVG_NS = "http://www.w3.org/2000/svg";
    let state = loadState();
    let callbacks = {};
    let dataOverride = null;
    let multiMonitorInfo = null;
    let profileInfo = null;
    let mountContainer = null;
    let mounted = false;
    let rootEl = null;
    let restorePillEl = null;
    let menuEl = null;
    let dragState = null;
    let activePtrDragAbort = null;
    let activePtrDragWheel = null;
    let activePtrDragSyncScroll = null;
    let html5AutoScrollRaf = null;
    let html5AutoScrollSpeed = 0;
    let html5AutoScrollEl = null;
    let html5AutoScrollVertical = false;
    let sidebarDragAbortController = null;
    let inlineRenameConvId = "";
    let lastRenderedTabs = [];
    let listenersBound = false;
    let middleClickPasteBlockUntil = 0;
    const MIDDLE_CLICK_PASTE_GUARD_MS = 250;
    let observer = null;
    let refreshTimer = null;
    let immediateRenderHandle = null;
    let immediateRenderIsRaf = false;
    let lastPathname = "";
    let savedScrollLeft = 0;
    let savedScrollTop = 0;
    let currentViewportEl = null;
    let currentTabsTrackEl = null;
    let lastActiveConvId = "";
    let stableSeenOrder = [];
    let lastRenderSignature = "";
    let lastStructureSignature = "";
    let lastProfileKey = "";
    let lastMmKey = "";
    let titleCache = loadTitleCache();
    let lsConversations = [];
    let knownPinnedTabs = loadKnownPinnedTabs();
    let pendingRemovedTabs = new Map();
    let locallyUnpinnedTabs = new Map();
    let pendingRenames = new Map();
    let lastPinnedCacheSig = "";
    let lastTitleFetchAt = 0;
    let titleFetchInFlight = false;
    const LS_RETRY_BACKOFF_MS = [1200, 2500, 5000, 10000];
    let lsBootRetryTimer = null;
    let lsBootRetryCount = 0;
    let lsFallbackRetryUsed = false;
    let unsubConversationStore = null;
    const HOVER_PREFETCH_DELAY_MS = 80;
    let hoverPrefetchTimer = null;
    let hoverPrefetchConvId = "";
    let hoverPrefetchBoundRoot = null;
    let splitDropOverlayEl = null;
    let lastSplitDropZone = "";
    let cachedLeftTrackWidth = 0;
    let measuredTabWidths = new Map();
    let syncedMmSpan = loadMmSpanState();
    let sharedTabsSnapshot = loadSharedTabs();
    let lastPublishedMmSpanKey = "";
    let lastPublishedSharedTabsKey = "";
    let mmSyncChannel = null;
    let remoteDragState = null;
    let periodicLsTimer = null;
    let spanMeasureAdjustments = 0;
    let lastSpanAdjustSig = "";
    let layoutRafId = null;
    let lastStaticClusterW = "";
    let lastRightClusterW = "";
    let cachedSidebarShell = null;
    let lastSidebarDropEl = null;
    let lastSidebarDropPos = "";
    let tabRefsById = new Map();
    let sidebarDomVersion = 0;
    let lsConvVersion = 0;
    let pendingOpsVersion = 0;
    let lastSyncedPinnedOrderSig = "";
    let lastSyncedPinnedOrderDomVer = -1;
    let lastSyncedPinnedContainer = null;
    let cachedDomTabs = null;
    let cachedDomTabsKey = "";
    let dragLayoutVersion = 0;

    function isHorizontalMode() {
      return Boolean(state.tabBarEnabled);
    }

    function loadTitleCache() {
      const map = new Map();
      try {
        const raw = window.localStorage?.getItem(TITLE_CACHE_KEY);
        if (!raw) return map;
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) return map;
        const entries = Object.entries(parsed);
        const start = Math.max(0, entries.length - TITLE_CACHE_MAX);
        for (let i = start; i < entries.length; i += 1) {
          const [rawId, rawTitle] = entries[i];
          const id = normalizeId(rawId);
          const title = String(rawTitle || "").replace(/\s+/g, " ").trim();
          if (id && isRealTitle(title)) map.set(id, title);
        }
      } catch (_err) {
        // Ignore storage read errors in restricted contexts.
      }
      return map;
    }

    function loadMmSpanState() {
      try {
        const raw = window.localStorage?.getItem(MM_SPAN_STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) return null;
        if (!Number.isFinite(Number(parsed.splitIdx))) return null;
        return {
          splitIdx: Math.max(0, Math.floor(Number(parsed.splitIdx))),
          totalCount: Number.isFinite(Number(parsed.totalCount)) ? Math.max(0, Math.floor(Number(parsed.totalCount))) : 0,
          tabIdsKey: String(parsed.tabIdsKey || ""),
          leftTrackWidth: Number.isFinite(Number(parsed.leftTrackWidth)) ? Math.max(0, Math.round(Number(parsed.leftTrackWidth))) : 0,
          updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : 0,
        };
      } catch (_err) {
        return null;
      }
    }

    function loadSharedTabs() {
      try {
        const raw = window.localStorage?.getItem(MM_SHARED_TABS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed) || !Array.isArray(parsed.tabs)) return null;
        const tabs = [];
        const seen = new Set();
        for (const item of parsed.tabs) {
          if (!isPlainObject(item)) continue;
          const id = normalizeId(item.id);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          tabs.push({
            id,
            title: String(item.title || "").replace(/\s+/g, " ").trim() || titleCache.get(id) || `Chat ${id.slice(0, 6)}`,
            active: Boolean(item.active),
            running: Boolean(item.running),
            unread: Boolean(item.unread),
            pinned: true,
            folderPath: String(item.folderPath || ""),
          });
        }
        return {
          tabs,
          updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : 0,
        };
      } catch (_err) {
        return null;
      }
    }

    function postMmSyncMessage(msg) {
      if (!mmSyncChannel) return;
      try {
        mmSyncChannel.postMessage(msg);
      } catch (_err) {
        // Ignore closed or unsupported BroadcastChannel writes.
      }
    }

    function publishMmSpanState(slice, trackWidth) {
      const cleanW = Math.max(0, Math.round(Number(trackWidth) || 0));
      const key = `${slice.splitIdx}|${slice.orderedTabs.length}|${slice.tabIdsKey}|${cleanW > 0 ? 1 : 0}`;
      if (key === lastPublishedMmSpanKey) return;
      lastPublishedMmSpanKey = key;
      const payload = {
        splitIdx: slice.splitIdx,
        totalCount: slice.orderedTabs.length,
        tabIdsKey: slice.tabIdsKey,
        leftTrackWidth: cleanW,
        updatedAt: Date.now(),
      };
      try {
        window.localStorage?.setItem(MM_SPAN_STATE_KEY, JSON.stringify(payload));
      } catch (_err) {
        // Ignore storage quota or sandbox errors.
      }
      postMmSyncMessage({ type: "mm-span", payload });
    }

    function publishSharedTabs(tabs) {
      const clean = [];
      for (const t of Array.isArray(tabs) ? tabs : []) {
        if (!isPlainObject(t)) continue;
        const id = normalizeId(t.id);
        if (!id) continue;
        clean.push({
          id,
          title: String(t.title || "").replace(/\s+/g, " ").trim(),
          running: Boolean(t.running),
          unread: Boolean(t.unread),
          pinned: true,
          folderPath: String(t.folderPath || ""),
        });
      }
      const key = clean
        .map((t) => `${t.id}|${t.title}|${t.running ? 1 : 0}|${t.unread ? 1 : 0}|${t.folderPath}`)
        .join(";");
      if (key === lastPublishedSharedTabsKey) return;
      lastPublishedSharedTabsKey = key;
      const payload = { tabs: clean, updatedAt: Date.now() };
      try {
        window.localStorage?.setItem(MM_SHARED_TABS_KEY, JSON.stringify(payload));
      } catch (_err) {
        // Ignore storage quota or sandbox errors.
      }
      postMmSyncMessage({ type: "shared-tabs", payload });
    }

    function loadKnownPinnedTabs() {
      const map = new Map();
      try {
        const raw = window.localStorage?.getItem(PINNED_CACHE_KEY);
        if (!raw) return map;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return map;
        const start = Math.max(0, parsed.length - 60);
        for (let i = start; i < parsed.length; i += 1) {
          const item = parsed[i];
          if (!isPlainObject(item)) continue;
          const id = normalizeId(item.id);
          if (!id) continue;
          const title = String(item.title || "").replace(/\s+/g, " ").trim();
          const updatedAt = Number(item.updatedAt || 0);
          map.set(id, {
            id,
            title: isRealTitle(title) ? title : "",
            updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
            folderPath: String(item.folderPath || ""),
            pinned: true,
          });
        }
      } catch (_err) {
        // Ignore storage read errors in restricted contexts.
      }
      return map;
    }

    function persistKnownPinnedTabs() {
      try {
        const entries = [];
        for (const [id, item] of knownPinnedTabs.entries()) {
          if (!id) continue;
          entries.push({
            id,
            title: isRealTitle(item?.title) ? String(item.title).replace(/\s+/g, " ").trim() : "",
            updatedAt: Number(item?.updatedAt || 0) || 0,
            folderPath: String(item?.folderPath || ""),
          });
        }
        const trimmed = entries.length > 60 ? entries.slice(entries.length - 60) : entries;
        const serialized = JSON.stringify(trimmed);
        if (serialized === lastPinnedCacheSig) return;
        lastPinnedCacheSig = serialized;
        window.localStorage?.setItem(PINNED_CACHE_KEY, serialized);
      } catch (_err) {
        // Ignore storage quota or sandbox errors.
      }
    }

    function persistTitleCache() {
      try {
        const obj = {};
        for (const [id, title] of titleCache.entries()) {
          obj[id] = title;
        }
        window.localStorage?.setItem(TITLE_CACHE_KEY, JSON.stringify(obj));
      } catch (_err) {
        // Ignore storage quota or sandbox errors.
      }
    }

    function cacheTabTitle(id, title) {
      const cleanId = normalizeId(id);
      const cleanTitle = String(title || "").replace(/\s+/g, " ").trim();
      if (!cleanId || !isRealTitle(cleanTitle)) return false;
      if (titleCache.get(cleanId) === cleanTitle) return false;
      if (titleCache.has(cleanId)) titleCache.delete(cleanId);
      titleCache.set(cleanId, cleanTitle);
      while (titleCache.size > TITLE_CACHE_MAX) {
        const oldestKey = titleCache.keys().next().value;
        if (oldestKey === undefined) break;
        titleCache.delete(oldestKey);
      }
      return true;
    }

    function seedTitleCacheFromMultiMonitor() {
      let dirty = false;
      try {
        const convs = window.__agyMultiMonitorUi?.getState?.()?.conversations;
        if (Array.isArray(convs)) {
          for (const conv of convs) {
            if (!isPlainObject(conv)) continue;
            const id = normalizeId(conv.id || conv.cascadeId || conv.conversationId);
            const title = conv.annotations?.title || conv.title;
            if (cacheTabTitle(id, title)) dirty = true;
          }
        } else if (isPlainObject(convs)) {
          for (const [rawKey, conv] of Object.entries(convs)) {
            if (!isPlainObject(conv)) continue;
            const id = normalizeId(conv.id || conv.cascadeId || conv.conversationId || rawKey);
            const title = conv.annotations?.title || conv.title;
            if (cacheTabTitle(id, title)) dirty = true;
          }
        }
      } catch (_err) {
        // Ignore missing or throwing bridge state.
      }
      return dirty;
    }

    function extractActivePaneTitle() {
      try {
        const toolbar = document.querySelector?.('[data-testid="pane-titlebar-toolbar"]');
        if (toolbar && toolbar.parentElement && toolbar.parentElement !== document.body) {
          const parent = toolbar.parentElement;
          const crumb = parent.querySelector?.('[data-testid*="breadcrumb" i], [aria-label*="breadcrumb" i]');
          if (crumb) {
            const ct = String(crumb.textContent || "").replace(/\s+/g, " ").trim();
            if (ct.length <= 120 && isRealTitle(ct)) return ct;
          }
          let prev = toolbar.previousElementSibling;
          while (prev) {
            const pt = String(prev.textContent || "").replace(/\s+/g, " ").trim();
            if (pt && pt.length <= 120 && isRealTitle(pt)) return pt;
            prev = prev.previousElementSibling;
          }
        }
      } catch (_err) {
        // Ignore selector errors in synthetic DOMs.
      }
      try {
        const docTitle = String(document.title || "")
          .replace(/\s*[-|\u2013\u2014]\s*Antigravity\s*$/i, "")
          .replace(/^\s*Antigravity\s*[-|\u2013\u2014]\s*/i, "")
          .replace(/\s+/g, " ")
          .trim();
        if (docTitle && docTitle.length <= 120 && isRealTitle(docTitle)) return docTitle;
      } catch (_err) {
        // Ignore document.title read errors.
      }
      return "";
    }

    function getLsCsrfToken() {
      if (typeof window === "undefined") return "";
      try {
        const appTok = window.__APP_CONFIG__?.csrfToken;
        if (typeof appTok === "string" && appTok.trim()) return appTok.trim();
      } catch {}
      try {
        const stored = window.localStorage?.getItem("agy_session_csrf_token");
        if (typeof stored === "string" && stored.trim()) return stored.trim();
      } catch {}
      try {
        const cookieStr = typeof document !== "undefined" ? String(document.cookie || "") : "";
        const entry = cookieStr.split("; ").find((part) => part.startsWith("csrfToken="));
        if (entry) {
          const val = decodeURIComponent(entry.slice("csrfToken=".length)).trim();
          if (val) return val;
        }
      } catch {}
      return String(window.__agyCsrfToken || window.__agyBootstrapCsrfToken || "").trim();
    }

    function callConversationRpc(method, body) {
      const fetchFn =
        typeof window !== "undefined" && typeof window.fetch === "function"
          ? window.fetch
          : typeof fetch === "function"
            ? fetch
            : null;
      if (!fetchFn) return Promise.resolve(null);
      const ep =
        typeof window !== "undefined" && window.__agyLsEndpoint && typeof window.__agyLsEndpoint === "object"
          ? window.__agyLsEndpoint
          : null;
      const headers = {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
      };
      if (ep?.headers && typeof ep.headers === "object") {
        for (const [k, v] of Object.entries(ep.headers)) {
          if (typeof v !== "string" || !v) continue;
          const lk = k.toLowerCase();
          if (
            lk === "authorization" ||
            lk === "x-codeium-session-id" ||
            lk === "x-codeium-csrf-token" ||
            lk === "x-antigravity-csrf-token"
          ) {
            headers[lk] = v;
          }
        }
      }
      const csrf =
        headers["x-codeium-csrf-token"] ||
        headers["x-antigravity-csrf-token"] ||
        getLsCsrfToken();
      if (csrf) {
        headers["x-codeium-csrf-token"] = String(csrf);
        headers["x-antigravity-csrf-token"] = String(csrf);
      }
      const locOrigin = typeof window !== "undefined" ? String(window.location?.origin || "") : "";
      const basePrefix =
        ep?.origin &&
        typeof ep.origin === "string" &&
        /^https?:\/\//i.test(ep.origin) &&
        (!locOrigin || locOrigin !== ep.origin)
          ? ep.origin
          : "";
      return Promise.resolve(
        fetchFn(`${basePrefix}/product.v1.ConversationService/${method}`, {
          method: "POST",
          credentials: "same-origin",
          headers,
          body: JSON.stringify(body || {}),
        })
      ).then((res) => {
        if (res && res.ok) return res.json();
        if (method === "UpdateConversation" && body?.conversationId && body?.annotations) {
          return fetchFn(`${basePrefix}/exa.language_server_pb.LanguageServerService/UpdateConversationAnnotations`, {
            method: "POST",
            credentials: "same-origin",
            headers,
            body: JSON.stringify({
              cascadeIds: [body.conversationId],
              annotations: body.annotations,
              mergeAnnotations: true,
            }),
          }).then((r2) => (r2 && r2.ok ? r2.json() : null));
        }
        return null;
      });
    }

    const PENDING_RENAME_TTL_MS = 10000;

    function markPendingRename(convId, title) {
      const id = normalizeId(convId);
      const clean = String(title || "").replace(/\s+/g, " ").trim();
      if (!id || !clean) return;
      pendingRenames.set(id, { title: clean, expiresAt: Date.now() + PENDING_RENAME_TTL_MS });
      pendingOpsVersion += 1;
    }

    function getPendingRename(convId) {
      const id = normalizeId(convId);
      if (!id || pendingRenames.size === 0) return "";
      const entry = pendingRenames.get(id);
      if (!entry) return "";
      if (Date.now() >= entry.expiresAt) {
        pendingRenames.delete(id);
        return "";
      }
      return entry.title;
    }

    function renameConversation(convId, newTitle) {
      const id = normalizeId(convId);
      const clean = String(newTitle || "").replace(/\s+/g, " ").trim();
      if (!id || !clean) return;
      markPendingRename(id, clean);
      if (cacheTabTitle(id, clean)) persistTitleCache();
      if (knownPinnedTabs.has(id)) {
        knownPinnedTabs.set(id, { ...knownPinnedTabs.get(id), title: clean });
        persistKnownPinnedTabs();
      }
      lsConversations = lsConversations.map((c) => (c.id === id ? { ...c, title: clean } : c));
      if (dataOverride && Array.isArray(dataOverride.tabs)) {
        dataOverride = {
          ...dataOverride,
          tabs: dataOverride.tabs.map((t) => (normalizeId(t.id) === id ? { ...t, title: clean } : t)),
        };
      }
      const store = getConversationStore();
      let nextRev = 0;
      if (store && typeof store.applyDelta === "function") {
        try {
          nextRev = (typeof store.getRev === "function" ? store.getRev() : 0) + 1;
          store.applyDelta({ id, title: clean, annotations: { title: clean } }, nextRev);
        } catch {}
      }
      lastRenderSignature = "";
      render();
      void callConversationRpc("UpdateConversation", {
        conversationId: id,
        annotations: { title: clean },
      })
        .then((res) => {
          if (res && typeof window !== "undefined") {
            try {
              const mmBridge = window.agyMultiMonitorBridge;
              if (mmBridge && typeof mmBridge.publishConversationDelta === "function") {
                void Promise.resolve(
                  mmBridge.publishConversationDelta({
                    type: "delta",
                    rev: nextRev || (typeof store?.getRev === "function" ? store.getRev() + 1 : 1),
                    delta: { id, title: clean, annotations: { title: clean } },
                  })
                ).catch(() => {});
              }
            } catch {}
          }
        })
        .catch(() => {});
    }

    const PENDING_REMOVE_TTL_MS = 30000;

    function isLocallyUnpinned(convId, lsConv = null) {
      const id = normalizeId(convId);
      if (!id || locallyUnpinnedTabs.size === 0) return false;
      const entry = locallyUnpinnedTabs.get(id);
      if (!entry) return false;
      if (lsConv?.pinned && entry.sawUnpinnedOnServer) {
        return false;
      }
      return true;
    }

    function clearConversationFromLocalState(id) {
      let changed = false;
      const next = sanitizeTabStripState(state);
      if (next.pinnedIds.includes(id)) {
        next.pinnedIds = next.pinnedIds.filter((pid) => pid !== id);
        changed = true;
      }
      if (next.tabOrder.includes(id)) {
        next.tabOrder = next.tabOrder.filter((tid) => tid !== id);
        changed = true;
      }
      if (next.tabGroupMap && Object.prototype.hasOwnProperty.call(next.tabGroupMap, id)) {
        delete next.tabGroupMap[id];
        changed = true;
      }
      stableSeenOrder = stableSeenOrder.filter((tid) => tid !== id);
      if (changed) commitState(next);
    }

    function removeConversationFromSharedTabs(id) {
      const source =
        sharedTabsSnapshot && Array.isArray(sharedTabsSnapshot.tabs)
          ? sharedTabsSnapshot
          : loadSharedTabs();
      if (source && Array.isArray(source.tabs)) {
        const filtered = source.tabs.filter((t) => normalizeId(t?.id) !== id);
        if (filtered.length !== source.tabs.length) {
          sharedTabsSnapshot = { ...source, tabs: filtered, updatedAt: Date.now() };
          publishSharedTabs(filtered);
        }
      }
    }

    function markPendingRemoved(convId, kind) {
      const id = normalizeId(convId);
      if (!id) return;
      pendingRemovedTabs.set(id, { kind, expiresAt: Date.now() + PENDING_REMOVE_TTL_MS });
      pendingOpsVersion += 1;
    }

    function getPendingRemoval(convId) {
      const id = normalizeId(convId);
      if (!id || pendingRemovedTabs.size === 0) return null;
      const entry = pendingRemovedTabs.get(id);
      if (!entry) return null;
      if (Date.now() >= entry.expiresAt) {
        pendingRemovedTabs.delete(id);
        return null;
      }
      return entry;
    }

    function unpinConversation(convId) {
      const id = normalizeId(convId);
      if (!id) return;
      locallyUnpinnedTabs.set(id, { at: Date.now(), sawUnpinnedOnServer: false });
      markPendingRemoved(id, "unpin");
      knownPinnedTabs.delete(id);
      persistKnownPinnedTabs();
      lsConversations = lsConversations.map((c) => (c.id === id ? { ...c, pinned: false } : c));
      lsConvVersion += 1;
      if (dataOverride && Array.isArray(dataOverride.tabs)) {
        dataOverride = {
          ...dataOverride,
          tabs: dataOverride.tabs.filter((t) => normalizeId(t.id) !== id),
        };
      }
      clearConversationFromLocalState(id);
      removeConversationFromSharedTabs(id);
      const store = getConversationStore();
      let nextRev = 0;
      if (store && typeof store.applyDelta === "function") {
        try {
          nextRev = (typeof store.getRev === "function" ? store.getRev() : 0) + 1;
          store.applyDelta({ id, pinned: false, annotations: { pinned: false } }, nextRev);
          if (typeof store.syncPrefetchPins === "function") {
            store.syncPrefetchPins(lsConversations.filter((c) => c.pinned).map((c) => c.id));
          }
        } catch {}
      }
      try {
        if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
          const escId = id.replace(/["\\]/g, "\\$&");
          for (const row of document.querySelectorAll(
            `[data-cascade-id="${escId}"], [data-conv-id="${escId}"], [data-conversation-id="${escId}"]`
          )) {
            if (row?.getAttribute?.("data-pinned") === "true") {
              row.setAttribute?.("data-pinned", "false");
            }
          }
        }
      } catch {}
      lastRenderSignature = "";
      cachedDomTabs = null;
      render();
      void callConversationRpc("UpdateConversation", {
        conversationId: id,
        annotations: { pinned: false },
      })
        .then((res) => {
          if (res) {
            try {
              const mmBridge = typeof window !== "undefined" ? window.agyMultiMonitorBridge : null;
              if (mmBridge && typeof mmBridge.publishConversationDelta === "function") {
                void Promise.resolve(
                  mmBridge.publishConversationDelta({
                    type: "delta",
                    rev: nextRev || (typeof store?.getRev === "function" ? store.getRev() + 1 : 1),
                    delta: { id, pinned: false, annotations: { pinned: false } },
                  })
                ).catch(() => {});
              }
            } catch {}
            lastTitleFetchAt = 0;
            maybeFetchConversations([], true);
          }
        })
        .catch(() => {});
    }

    function archiveConversation(convId) {
      const id = normalizeId(convId);
      if (!id) return;
      markPendingRemoved(id, "archive");
      knownPinnedTabs.delete(id);
      persistKnownPinnedTabs();
      lsConversations = lsConversations.filter((c) => c.id !== id);
      lsConvVersion += 1;
      if (dataOverride && Array.isArray(dataOverride.tabs)) {
        dataOverride = {
          ...dataOverride,
          tabs: dataOverride.tabs.filter((t) => normalizeId(t.id) !== id),
        };
      }
      clearConversationFromLocalState(id);
      removeConversationFromSharedTabs(id);
      const store = getConversationStore();
      if (store && typeof store.applyDelta === "function") {
        try {
          const nextRev = (typeof store.getRev === "function" ? store.getRev() : 0) + 1;
          store.applyDelta({ id, deleted: true }, nextRev);
        } catch {}
      }
      lastRenderSignature = "";
      cachedDomTabs = null;
      render();
      void callConversationRpc("UpdateConversation", {
        conversationId: id,
        annotations: { archived: true },
      }).catch(() => {});
    }

    function deleteConversation(convId) {
      const id = normalizeId(convId);
      if (!id) return;
      markPendingRemoved(id, "delete");
      knownPinnedTabs.delete(id);
      persistKnownPinnedTabs();
      lsConversations = lsConversations.filter((c) => c.id !== id);
      lsConvVersion += 1;
      if (dataOverride && Array.isArray(dataOverride.tabs)) {
        dataOverride = {
          ...dataOverride,
          tabs: dataOverride.tabs.filter((t) => normalizeId(t.id) !== id),
        };
      }
      clearConversationFromLocalState(id);
      removeConversationFromSharedTabs(id);
      const store = getConversationStore();
      if (store && typeof store.applyDelta === "function") {
        try {
          const nextRev = (typeof store.getRev === "function" ? store.getRev() : 0) + 1;
          store.applyDelta({ id, deleted: true }, nextRev);
        } catch {}
      }
      lastRenderSignature = "";
      cachedDomTabs = null;
      render();
      void callConversationRpc("DeleteConversation", {
        conversationId: id,
      }).catch(() => {});
    }

    function getConversationStore() {
      try {
        if (typeof window !== "undefined") {
          const store = window.__agyConversationStore;
          if (
            store &&
            typeof store.getList === "function" &&
            typeof store.applySnapshot === "function" &&
            typeof store.subscribe === "function"
          ) {
            return store;
          }
        }
      } catch (_err) {
        // Ignore restricted global access.
      }
      return null;
    }

    function applyNormalizedConversationList(rawList) {
      if (!Array.isArray(rawList)) return { dirty: false, listChanged: false, nextList: lsConversations, ignoredEmpty: false };
      if (rawList.length === 0 && lsConversations.length > 0) {
        return { dirty: false, listChanged: false, nextList: lsConversations, ignoredEmpty: true };
      }
      let dirty = false;
      const nextList = [];
      for (const conv of rawList) {
        if (!isPlainObject(conv)) continue;
        const id = normalizeId(conv.id || conv.cascadeId || conv.conversationId);
        if (!id) continue;
        const rawTitle = String(conv.annotations?.title || conv.title || "").replace(/\s+/g, " ").trim();
        const pendingTitle = getPendingRename(id);
        let effectiveTitle = rawTitle;
        if (pendingTitle) {
          if (rawTitle === pendingTitle) {
            pendingRenames.delete(id);
          } else {
            effectiveTitle = pendingTitle;
          }
        }
        if (isRealTitle(effectiveTitle) && cacheTabTitle(id, effectiveTitle)) dirty = true;
        const runState = String(conv.state?.runState || conv.runState || "").toUpperCase();
        const rawUpdated =
          conv.updateTime ||
          conv.metadata?.updateTime ||
          conv.state?.updateTime ||
          conv.lastModifiedTime ||
          "";
        const parsedUpdated = rawUpdated ? Date.parse(String(rawUpdated)) : 0;
        const updatedAt =
          typeof conv.updatedAt === "number" && Number.isFinite(conv.updatedAt) && conv.updatedAt > 0
            ? conv.updatedAt
            : Number.isFinite(parsedUpdated) && parsedUpdated > 0
              ? parsedUpdated
              : 0;
        const pendingRem = getPendingRemoval(id);
        const rawPinned = Boolean(conv.annotations?.pinned || conv.pinned);
        const localUnpin = locallyUnpinnedTabs.get(id);
        if (!rawPinned) {
          if (localUnpin) localUnpin.sawUnpinnedOnServer = true;
          if (pendingRem && pendingRem.kind === "unpin") pendingRemovedTabs.delete(id);
        } else if (localUnpin && localUnpin.sawUnpinnedOnServer) {
          locallyUnpinnedTabs.delete(id);
        }
        const isPinned = rawPinned && !pendingRem && !(localUnpin && !localUnpin.sawUnpinnedOnServer);
        if (!isPinned) {
          knownPinnedTabs.delete(id);
        }
        if (pendingRem && (pendingRem.kind === "archive" || pendingRem.kind === "delete")) {
          continue;
        }
        nextList.push({
          id,
          title: isRealTitle(effectiveTitle) ? effectiveTitle : titleCache.get(id) || "",
          pinned: isPinned,
          running: Boolean(conv.running) || runState.includes("RUNNING"),
          hasTasks: Boolean(
            conv.hasTasks ||
              conv.state?.activeTasksCount > 0 ||
              conv.state?.runningTerminalsCount > 0 ||
              conv.hasRunningTasks ||
              conv.hasRunningTerminals
          ),
          updatedAt,
          projectId: normalizeId(conv.metadata?.projectId || conv.projectId || ""),
        });
      }
      const prevKey = lsConversations
        .map(
          (c) =>
            `${c.id}|${c.title}|${c.pinned ? 1 : 0}|${c.running ? 1 : 0}|${c.hasTasks ? 1 : 0}|${c.updatedAt || 0}`
        )
        .join(";");
      const nextKey = nextList
        .map(
          (c) =>
            `${c.id}|${c.title}|${c.pinned ? 1 : 0}|${c.running ? 1 : 0}|${c.hasTasks ? 1 : 0}|${c.updatedAt || 0}`
        )
        .join(";");
      const listChanged = prevKey !== nextKey;
      if (listChanged) {
        lsConversations = nextList;
        lsConvVersion += 1;
      } else if (dirty) {
        lsConvVersion += 1;
      }
      if (dirty) {
        persistTitleCache();
      }
      persistKnownPinnedTabs();
      return { dirty, listChanged, nextList };
    }

    function hydrateFromConversationStore(store) {
      if (!store) return false;
      let cached = null;
      try {
        cached = store.getList();
      } catch (_err) {
        return false;
      }
      if (!Array.isArray(cached) || cached.length === 0) return false;
      const { dirty, listChanged } = applyNormalizedConversationList(cached);
      if (typeof store.syncPrefetchPins === "function") {
        try {
          store.syncPrefetchPins(lsConversations.filter((c) => c.pinned).map((c) => c.id));
        } catch {}
      }
      return dirty || listChanged;
    }

    function clearBootRetryTimer() {
      lsBootRetryCount = 0;
      lsFallbackRetryUsed = false;
      if (lsBootRetryTimer) {
        clearTimeout(lsBootRetryTimer);
        lsBootRetryTimer = null;
      }
    }

    function scheduleLsRetryBackoff() {
      if (lsBootRetryCount >= LS_RETRY_BACKOFF_MS.length) return;
      if (!mounted || !state.tabBarEnabled || lsBootRetryTimer) return;
      const delayMs = LS_RETRY_BACKOFF_MS[lsBootRetryCount];
      lsBootRetryCount += 1;
      lsFallbackRetryUsed = lsBootRetryCount >= LS_RETRY_BACKOFF_MS.length;
      lastTitleFetchAt = 0;
      lsBootRetryTimer = setTimeout(() => {
        lsBootRetryTimer = null;
        if (mounted && state.tabBarEnabled) {
          maybeFetchConversations(lastRenderedTabs, true);
        }
      }, delayMs);
      lsBootRetryTimer.unref?.();
    }

    function ensureConversationStoreSubscription() {
      if (unsubConversationStore) return;
      const store = getConversationStore();
      if (!store) return;
      unsubConversationStore = store.subscribe(() => {
        if (!mounted) return;
        const changed = hydrateFromConversationStore(store);
        if (lsConversations.length > 0) {
          clearBootRetryTimer();
        }
        if (changed) {
          scheduleImmediateRender();
        }
      });
    }

    function clearHoverPrefetchTimer() {
      hoverPrefetchConvId = "";
      if (hoverPrefetchTimer) {
        clearTimeout(hoverPrefetchTimer);
        hoverPrefetchTimer = null;
      }
    }

    function prefetchConversationById(rawId) {
      const id = normalizeId(rawId);
      if (!id) return;
      const store = getConversationStore();
      if (!store || typeof store.prefetch !== "function") return;
      if (typeof store.isPrefetchFresh === "function" && store.isPrefetchFresh(id)) return;
      try {
        void Promise.resolve(
          store.prefetch(id, (targetId) =>
            callConversationRpc("GetConversation", { conversationId: targetId })
          )
        ).catch(() => {});
      } catch (_err) {
        // Hover prefetch is best-effort and must not disrupt navigation.
      }
    }

    function onTabStripPointerEnter(ev) {
      const target = ev?.target;
      const tabEl =
        target && typeof target.closest === "function"
          ? target.closest(".agy-tab[data-conv-id]")
          : null;
      if (!tabEl) return;
      const convId = normalizeId(tabEl.dataset?.convId || tabEl.getAttribute?.("data-conv-id"));
      if (!convId) return;
      if (hoverPrefetchConvId === convId && hoverPrefetchTimer) return;
      clearHoverPrefetchTimer();
      hoverPrefetchConvId = convId;
      hoverPrefetchTimer = setTimeout(() => {
        hoverPrefetchTimer = null;
        const targetId = hoverPrefetchConvId;
        hoverPrefetchConvId = "";
        if (mounted && targetId) {
          prefetchConversationById(targetId);
        }
      }, HOVER_PREFETCH_DELAY_MS);
      hoverPrefetchTimer.unref?.();
    }

    function onTabStripPointerLeave(ev) {
      if (!hoverPrefetchConvId) return;
      const target = ev?.target;
      const tabEl =
        target && typeof target.closest === "function"
          ? target.closest(".agy-tab[data-conv-id]")
          : null;
      if (!tabEl) return;
      const convId = normalizeId(tabEl.dataset?.convId || tabEl.getAttribute?.("data-conv-id"));
      if (convId && convId === hoverPrefetchConvId) {
        clearHoverPrefetchTimer();
      }
    }

    function unbindHoverPrefetchListener() {
      clearHoverPrefetchTimer();
      if (hoverPrefetchBoundRoot) {
        hoverPrefetchBoundRoot.removeEventListener?.("pointerenter", onTabStripPointerEnter, true);
        hoverPrefetchBoundRoot.removeEventListener?.("pointerleave", onTabStripPointerLeave, true);
        hoverPrefetchBoundRoot = null;
      }
    }

    function bindHoverPrefetchListener() {
      if (!rootEl || typeof rootEl.addEventListener !== "function") return;
      if (hoverPrefetchBoundRoot === rootEl) return;
      unbindHoverPrefetchListener();
      rootEl.addEventListener("pointerenter", onTabStripPointerEnter, true);
      rootEl.addEventListener("pointerleave", onTabStripPointerLeave, true);
      hoverPrefetchBoundRoot = rootEl;
    }

    function maybeFetchConversations(tabs, force = false) {
      if (dataOverride && Array.isArray(dataOverride.tabs)) return;
      const store = getConversationStore();
      if (store) {
        ensureConversationStoreSubscription();
        if (lsConversations.length === 0) {
          const hydrated = hydrateFromConversationStore(store);
          if (hydrated && mounted) render();
        }
      }
      const fetchFn =
        typeof window !== "undefined" && typeof window.fetch === "function"
          ? window.fetch
          : typeof fetch === "function"
            ? fetch
            : null;
      if (!fetchFn || titleFetchInFlight) return;
      const missing = tabs.some((t) => !isRealTitle(t.title));
      const storeFresh =
        store && typeof store.isFresh === "function" ? store.isFresh(TITLE_FETCH_INTERVAL_MS) : false;
      const now = Date.now();
      const stale =
        Boolean(state.tabBarEnabled) &&
        !storeFresh &&
        (lastTitleFetchAt === 0 || now - lastTitleFetchAt >= TITLE_FETCH_INTERVAL_MS);
      const needsList = force || (Boolean(state.tabBarEnabled) && lsConversations.length === 0) || missing || stale;
      if (!needsList) return;
      const minInterval = force ? 2000 : 10000;
      if (lastTitleFetchAt > 0 && now - lastTitleFetchAt < minInterval) return;
      lastTitleFetchAt = now;
      titleFetchInFlight = true;
      try {
        callConversationRpc("ListConversations", { pageSize: 100, includeArchived: false })
          .then((payload) => {
            if (!payload || !isPlainObject(payload)) {
              scheduleLsRetryBackoff();
              return;
            }
            const convs = Array.isArray(payload.conversations) ? payload.conversations : [];
            if (convs.length === 0 && lsConversations.length > 0) {
              scheduleLsRetryBackoff();
              return;
            }
            clearBootRetryTimer();
            const { dirty, listChanged, nextList, ignoredEmpty } = applyNormalizedConversationList(convs);
            if (ignoredEmpty) return;
            if (store) {
              try {
                store.applySnapshot(nextList);
                if (typeof store.syncPrefetchPins === "function") {
                  store.syncPrefetchPins(nextList.filter((c) => c.pinned).map((c) => c.id));
                }
              } catch {}
            }
            if ((dirty || listChanged) && mounted) scheduleImmediateRender();
          })
          .catch(() => {
            scheduleLsRetryBackoff();
          })
          .finally(() => {
            titleFetchInFlight = false;
          });
      } catch (_err) {
        titleFetchInFlight = false;
      }
    }

    function loadState() {
      try {
        const raw = window.localStorage?.getItem(STORAGE_KEY);
        if (raw) return sanitizeTabStripState(JSON.parse(raw));
      } catch (_err) {
        // Ignore storage read errors in restricted contexts.
      }
      return sanitizeTabStripState(DEFAULT_TAB_STRIP_STATE);
    }

    function persistState(nextState) {
      const stamped = {
        ...nextState,
        updatedAt: Date.now(),
      };
      state = sanitizeTabStripState(stamped);
      try {
        window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (_err) {
        // Ignore storage quota or sandbox errors.
      }
      try {
        const bridge = window.agyAccountBridge;
        if (bridge && typeof bridge.saveConfig === "function") {
          void Promise.resolve(bridge.saveConfig({ tabStrip: cloneState(state) })).catch(
            () => {}
          );
        }
      } catch (_err) {
        // Ignore bridge errors so local UI stays responsive.
      }
    }

    function commitState(nextState, { persist = true, notify = true } = {}) {
      state = sanitizeTabStripState(nextState);
      if (persist) persistState(state);
      applyDocumentAttrs();
      render();
      if (notify && typeof callbacks.onStateChange === "function") {
        try {
          callbacks.onStateChange(cloneState(state));
        } catch (_err) {
          // Callback errors should not break tab strip rendering.
        }
      }
    }

    function applyDocumentAttrs() {
      const docEl = document.documentElement;
      if (!docEl) return;
      if (!mounted) {
        for (const key of [
          "agyCustomSidebar",
          "agyNativeMode",
          "agySidebarPos",
          "agySidebarHidden",
          "agyTabbarEnabled",
          "agyTabbarPos",
          "agySidebarVisible",
          "agySidebarSide",
        ]) {
          delete docEl.dataset[key];
        }
        for (const attr of [
          "data-agy-custom-sidebar",
          "data-agy-native-mode",
          "data-agy-sidebar-pos",
          "data-agy-sidebar-hidden",
          "data-agy-tabbar-enabled",
          "data-agy-tabbar-pos",
          "data-agy-sidebar-visible",
          "data-agy-sidebar-side",
        ]) {
          docEl.removeAttribute?.(attr);
        }
        return;
      }
      const setDocAttr = (key, val) => {
        if (docEl.dataset[key] !== val) docEl.dataset[key] = val;
      };
      setDocAttr("agyTabbarEnabled", state.tabBarEnabled ? "1" : "0");
      setDocAttr("agyTabbarPos", state.tabBarPosition);
      setDocAttr("agySidebarVisible", state.sidebarVisible ? "1" : "0");
      setDocAttr("agySidebarSide", state.sidebarPosition);
      setDocAttr("agySidebarPos", state.tabBarEnabled ? state.tabBarPosition : state.sidebarPosition);
      setDocAttr("agySidebarHidden", state.sidebarVisible ? "0" : "1");
      if (state.tabBarEnabled) {
        setDocAttr("agyCustomSidebar", "1");
      } else if (docEl.dataset.agyCustomSidebar !== undefined) {
        delete docEl.dataset.agyCustomSidebar;
        docEl.removeAttribute?.("data-agy-custom-sidebar");
      }
      if (state.sidebarVisible) {
        setDocAttr("agyNativeMode", "1");
      } else if (docEl.dataset.agyNativeMode !== undefined) {
        delete docEl.dataset.agyNativeMode;
        docEl.removeAttribute?.("data-agy-native-mode");
      }
    }

    function makeSvg(viewBox, pathDefs) {
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", viewBox);
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.75");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      for (const def of pathDefs) {
        const el = document.createElementNS(SVG_NS, def.tag || "path");
        for (const [k, v] of Object.entries(def)) {
          if (k === "tag") continue;
          el.setAttribute(k, String(v));
        }
        svg.appendChild(el);
      }
      return svg;
    }

    function makeMonitorIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "rect", x: "2", y: "4", width: "9", height: "7", rx: "1.5" },
        { tag: "rect", x: "13", y: "4", width: "9", height: "7", rx: "1.5" },
        { tag: "path", d: "M6.5 11v3m11-3v3M4 14h5m6 0h5" },
      ]);
    }

    function makeSshIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "rect", x: "3", y: "4", width: "18", height: "6", rx: "1.5" },
        { tag: "rect", x: "3", y: "14", width: "18", height: "6", rx: "1.5" },
        { tag: "circle", cx: "7", cy: "7", r: "0.75", fill: "currentColor" },
        { tag: "circle", cx: "7", cy: "17", r: "0.75", fill: "currentColor" },
        { tag: "path", d: "M11 7h6m-6 10h6" },
      ]);
    }

    function makeSettingsIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "circle", cx: "12", cy: "12", r: "3" },
        {
          d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
        },
      ]);
    }

    function makeRestoreIcon(pos) {
      const paths = {
        top: [{ d: "M4 6h16M12 10v8m0 0-4-4m4 4 4-4" }],
        bottom: [{ d: "M4 18h16M12 14V6m0 0-4 4m4-4 4 4" }],
        left: [{ d: "M6 4v16m4-8h8m0 0-4-4m4 4-4 4" }],
        right: [{ d: "M18 4v16m-4-8H6m0 0 4-4m-4 4 4 4" }],
      };
      return makeSvg("0 0 24 24", paths[pos] || paths.left);
    }

    function parseConvIdsFromPathname(pathname) {
      const m = /\/c\/([^/?#]+)/.exec(String(pathname || ""));
      if (!m) return [];
      const out = [];
      for (const part of m[1].split(/\+|%2b/i)) {
        let decoded = part;
        try {
          decoded = decodeURIComponent(part);
        } catch (_err) {
          decoded = part;
        }
        const id = normalizeId(decoded);
        if (id && !out.includes(id)) out.push(id);
      }
      return out;
    }

    function makeMenuIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "rect", x: "3", y: "4", width: "18", height: "16", rx: "2.5" },
        { tag: "path", d: "M9 4v16" },
      ]);
    }

    function makeSearchIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "circle", cx: "11", cy: "11", r: "6.5" },
        { tag: "path", d: "M16 16l4.5 4.5" },
      ]);
    }

    function makeAutomationsIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "circle", cx: "12", cy: "12", r: "8.5" },
        { tag: "path", d: "M12 7.5v4.8l3.2 2" },
      ]);
    }

    function makePluginsIcon() {
      return makeSvg("0 0 24 24", [
        { tag: "rect", x: "3.5", y: "3.5", width: "7", height: "7", rx: "1.5" },
        { tag: "rect", x: "13.5", y: "3.5", width: "7", height: "7", rx: "1.5" },
        { tag: "rect", x: "3.5", y: "13.5", width: "7", height: "7", rx: "1.5" },
        { tag: "rect", x: "13.5", y: "13.5", width: "7", height: "7", rx: "1.5" },
      ]);
    }

    function makePlusIcon() {
      const svg = makeSvg("0 0 14 14", [{ d: "M7 2.5v9M2.5 7h9" }]);
      svg.setAttribute("width", "14");
      svg.setAttribute("height", "14");
      svg.setAttribute("stroke-width", "1.8");
      return svg;
    }

    function makeCloseIcon() {
      const svg = makeSvg("0 0 12 12", [{ d: "M2.75 2.75l6.5 6.5M9.25 2.75l-6.5 6.5" }]);
      svg.setAttribute("width", "10");
      svg.setAttribute("height", "10");
      svg.setAttribute("stroke-width", "1.6");
      return svg;
    }

    function makeChevronIcon(dir) {
      const svg = makeSvg("0 0 12 12", [
        { d: dir === "left" ? "M7.5 2.5L4 6l3.5 3.5" : "M4.5 2.5L8 6l-3.5 3.5" },
      ]);
      svg.setAttribute("width", "12");
      svg.setAttribute("height", "12");
      svg.setAttribute("stroke-width", "1.8");
      return svg;
    }

    function updateScrollIndicators() {
      const vp = currentViewportEl;
      const track = currentTabsTrackEl;
      if (!vp || !track) return;
      const horizontal = state.tabBarEnabled
        ? state.tabBarPosition === "top" || state.tabBarPosition === "bottom"
        : state.position === "top" || state.position === "bottom";
      if (!horizontal) {
        vp.dataset.canScrollLeft = "0";
        vp.dataset.canScrollRight = "0";
        return;
      }
      const maxScroll = Math.max(0, (track.scrollWidth || 0) - (track.clientWidth || 0));
      const sl = track.scrollLeft || 0;
      const prevLeft = vp.dataset.canScrollLeft;
      const prevRight = vp.dataset.canScrollRight;
      // Hysteresis prevents subpixel scroll oscillation from toggling overflow chevrons.
      const nextLeft = maxScroll > 6 && sl > 3 ? "1" : "0";
      const nextRight = maxScroll > 6 && sl < maxScroll - 3 ? "1" : "0";
      if (prevLeft !== nextLeft) vp.dataset.canScrollLeft = nextLeft;
      if (prevRight !== nextRight) vp.dataset.canScrollRight = nextRight;
    }

    function syncStaticClusterOffset(shellOverride) {
      const docEl = document.documentElement;
      if (!docEl || !docEl.style || typeof docEl.style.setProperty !== "function") return;
      if (typeof document.querySelector !== "function") return;
      let overlay = null;
      try {
        const anchor =
          document.querySelector('[data-testid="sidebar-toggle"]') ||
          document.querySelector('[data-testid="sidebar-search-button"]');
        overlay = anchor?.closest?.("div.absolute.left-0.top-0") || null;
      } catch (_err) {
        overlay = null;
      }
      if (!overlay) {
        if (lastStaticClusterW !== "") {
          lastStaticClusterW = "";
      clearRightClusterClearance();
          docEl.style.removeProperty?.("--agy-static-cluster-w");
        }
        return;
      }
      const shell =
        shellOverride ||
        overlay.closest?.(".agy-inset-shell") ||
        overlay.parentElement ||
        null;
      const oRect =
        typeof overlay.getBoundingClientRect === "function" ? overlay.getBoundingClientRect() : null;
      const sRect =
        shell && typeof shell.getBoundingClientRect === "function"
          ? shell.getBoundingClientRect()
          : null;
      if (oRect && oRect.width > 0) {
        const baseLeft = sRect ? sRect.left : 0;
        const width = Math.ceil(oRect.right - baseLeft + 8);
        if (width > 0) {
          const val = `${width}px`;
          if (lastStaticClusterW !== val) {
            lastStaticClusterW = val;
            docEl.style.setProperty("--agy-static-cluster-w", val);
          }
          return;
        }
      }
      if (lastStaticClusterW !== "") {
        lastStaticClusterW = "";
      clearRightClusterClearance();
        docEl.style.removeProperty?.("--agy-static-cluster-w");
      }
    }

    function clearRightClusterClearance() {
      const docEl = document.documentElement;
      if (lastRightClusterW !== "") {
        lastRightClusterW = "";
        docEl?.style?.removeProperty?.("--agy-right-cluster-w");
      }
      if (typeof document.querySelectorAll === "function") {
        try {
          const stamped = document.querySelectorAll("[data-agy-right-cluster-clear]");
          for (const node of stamped) {
            node.removeAttribute?.("data-agy-right-cluster-clear");
          }
        } catch (_err) {
          // Ignore selector failures in minimal synthetic DOMs.
        }
      }
    }

    function syncRightClusterClearance(shellOverride) {
      const docEl = document.documentElement;
      if (!docEl || !docEl.style || typeof docEl.style.setProperty !== "function") return;
      if (typeof document.querySelectorAll !== "function") return;

      let overlay = null;
      let oRect = null;
      try {
        const candidates = document.querySelectorAll(
          'div.absolute.right-0.top-0, [class*="absolute"][class*="right-0"][class*="top-0"], div.absolute.right-0'
        );
        for (const el of candidates) {
          if (!el || el.id === ROOT_ID) continue;
          if (el.closest?.(`#${ROOT_ID}, [id^="agy-"]`)) continue;
          if (typeof el.querySelector === "function" && !el.querySelector("button")) continue;
          const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          if (!r || r.width < 20 || r.width > 220 || r.height < 20 || r.height > 64) continue;
          overlay = el;
          oRect = r;
          break;
        }
      } catch (_err) {
        overlay = null;
        oRect = null;
      }

      if (!overlay || !oRect) {
        clearRightClusterClearance();
        return;
      }

      const shell =
        shellOverride ||
        overlay.closest?.(".agy-inset-shell") ||
        overlay.parentElement ||
        null;
      const sRect =
        shell && typeof shell.getBoundingClientRect === "function"
          ? shell.getBoundingClientRect()
          : null;
      const baseRight = sRect && sRect.right > 0 ? sRect.right : (typeof window.innerWidth === "number" ? window.innerWidth : oRect.right);
      const btnCount =
        typeof overlay.querySelectorAll === "function"
          ? overlay.querySelectorAll("button").length
          : 0;
      const minClearance = btnCount >= 2 ? btnCount * 32 + 12 : 0;
      const clearance = Math.max(Math.ceil(baseRight - oRect.left + 4), minClearance);
      if (clearance > 0) {
        const val = `${clearance}px`;
        if (lastRightClusterW !== val) {
          lastRightClusterW = val;
          docEl.style.setProperty("--agy-right-cluster-w", val);
        }
      } else if (lastRightClusterW !== "") {
        lastRightClusterW = "";
        docEl.style.removeProperty?.("--agy-right-cluster-w");
      }

      const colliding = new Set();
      const intersectsRightCluster = (rect) =>
        Boolean(
          rect &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top < oRect.bottom &&
            rect.bottom > oRect.top &&
            rect.right > oRect.left - 4
        );

      try {
        const headerCandidates = document.querySelectorAll(
          '[class*="container/titlebar"], [data-testid="pane-titlebar-toolbar"]'
        );
        for (const el of headerCandidates) {
          if (!el || el === overlay || el.contains?.(overlay) || overlay.contains?.(el)) continue;
          if (el.closest?.(`#${ROOT_ID}, [id^="agy-"]`)) continue;
          const hRect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          if (intersectsRightCluster(hRect) && hRect.height <= 64 && hRect.width >= 120) {
            colliding.add(el);
          }
        }
      } catch (_err) {
        // Ignore selector errors in minimal synthetic DOMs.
      }

      try {
        const buttons = document.querySelectorAll("button");
        for (const btn of buttons) {
          if (!btn || btn === overlay || overlay.contains?.(btn)) continue;
          if (
            btn.closest?.(
              `#${ROOT_ID}, [id^="agy-"], .prose, .markdown, article, [data-testid="conversation-list-sidebar"], [role="navigation"], .surface-composer-card, [role="dialog"]`
            )
          ) {
            continue;
          }
          const bRect = typeof btn.getBoundingClientRect === "function" ? btn.getBoundingClientRect() : null;
          if (!intersectsRightCluster(bRect)) continue;
          let cur = btn.parentElement;
          let targetRow = null;
          while (cur && cur !== document.body && cur !== document.documentElement) {
            if (cur.contains?.(overlay)) break;
            const cRect = typeof cur.getBoundingClientRect === "function" ? cur.getBoundingClientRect() : null;
            if (!cRect || cRect.height > 64) break;
            if (cRect.width >= 120) {
              targetRow = cur;
            }
            cur = cur.parentElement;
          }
          if (targetRow) colliding.add(targetRow);
        }
      } catch (_err) {
        // Ignore selector errors in minimal synthetic DOMs.
      }

      /* Keep only outermost colliding containers so padding-right is never applied twice. */
      for (const node of Array.from(colliding)) {
        let cur = node.parentElement;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (colliding.has(cur)) {
            colliding.delete(node);
            break;
          }
          cur = cur.parentElement;
        }
      }

      try {
        const prevStamped = document.querySelectorAll("[data-agy-right-cluster-clear]");
        for (const node of prevStamped) {
          if (!colliding.has(node)) {
            node.removeAttribute?.("data-agy-right-cluster-clear");
          }
        }
      } catch (_err) {
        // Ignore selector errors in minimal synthetic DOMs.
      }

      for (const node of colliding) {
        if (node.getAttribute?.("data-agy-right-cluster-clear") !== "1") {
          node.setAttribute?.("data-agy-right-cluster-clear", "1");
        }
      }
    }

    function runResizeLayoutSync() {
      updateScrollIndicators();
      syncStaticClusterOffset();
      syncRightClusterClearance();
      if (currentViewportEl && typeof currentViewportEl.clientWidth === "number") {
        const mmInfo = getEffectiveMultiMonitor();
        const isLeftHalf = mmInfo.swapMonitors
          ? mmInfo.windowRole === "secondary"
          : mmInfo.windowRole === "primary";
        if (
          mmInfo.active &&
          state.tabBarEnabled &&
          (mmInfo.windowRole === "primary" || mmInfo.windowRole === "secondary") &&
          isLeftHalf
        ) {
          const nextW = Math.max(0, Math.floor(currentViewportEl.clientWidth || 0));
          if (nextW > 0 && nextW !== cachedLeftTrackWidth) {
            cachedLeftTrackWidth = nextW;
            render();
          }
        }
      }
    }

    function onWindowResize() {
      dragLayoutVersion += 1;
      if (menuEl) closeContextMenu();
      if (typeof window.requestAnimationFrame === "function") {
        if (layoutRafId !== null && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(layoutRafId);
        }
        layoutRafId = window.requestAnimationFrame(() => {
          layoutRafId = null;
          if (!mounted) return;
          runResizeLayoutSync();
        });
      } else {
        runResizeLayoutSync();
      }
    }

    function makeWindowControlSvg(action) {
      let svg;
      if (action === "minimize") {
        svg = makeSvg("0 0 12 12", [{ d: "M2 6h8" }]);
      } else if (action === "maximize") {
        svg = makeSvg("0 0 12 12", [{ tag: "rect", x: "2", y: "2", width: "8", height: "8", rx: "0.75" }]);
      } else if (action === "restore") {
        svg = makeSvg("0 0 12 12", [
          { tag: "rect", x: "2", y: "3.5", width: "6.5", height: "6.5", rx: "0.75" },
          { d: "M3.8 3.5V2.2h6v6H8.5" },
        ]);
      } else {
        svg = makeSvg("0 0 12 12", [{ d: "M2.5 2.5l7 7M9.5 2.5l-7 7" }]);
      }
      svg.setAttribute("width", "12");
      svg.setAttribute("height", "12");
      svg.setAttribute("stroke-width", "1.2");
      return svg;
    }

    function tagNativeSidebarShell() {
      if (typeof document === "undefined" || typeof document.querySelector !== "function") {
        return null;
      }
      if (cachedSidebarShell) {
        const { shell, wrap, nav } = cachedSidebarShell;
        const navAlive =
          nav &&
          (typeof nav.isConnected === "boolean" ? nav.isConnected : Boolean(nav.parentNode));
        if (
          navAlive &&
          wrap?.dataset?.agyNativeSidebarWrap === "1" &&
          (!shell || shell.dataset?.agyNativeShell === "1")
        ) {
          return cachedSidebarShell;
        }
        cachedSidebarShell = null;
      }
      let nav = null;
      try {
        nav = document.querySelector('[role="navigation"][aria-label="Sidebar"]');
      } catch (_err) {
        nav = null;
      }
      if (!nav) {
        try {
          const newBtn = document.querySelector('[data-testid="new-conversation-button"]');
          let cur = newBtn;
          while (cur && cur !== document.body) {
            if (cur.getAttribute?.("role") === "navigation") {
              nav = cur;
              break;
            }
            cur = cur.parentElement;
          }
        } catch (_err) {
          nav = null;
        }
      }
      if (!nav) {
        try {
          const section = document.querySelector("[data-sidebar-section-id]");
          let cur = section;
          while (cur && cur !== document.body) {
            const role = cur.getAttribute?.("role");
            const tag = String(cur.tagName || "").toUpperCase();
            if (role === "navigation" || tag === "ASIDE") {
              nav = cur;
              break;
            }
            cur = cur.parentElement;
          }
          if (!nav && section) {
            nav = section.parentElement && section.parentElement !== document.body ? section.parentElement : section;
          }
        } catch (_err) {
          nav = null;
        }
      }
      if (!nav) return null;

      // Walk up from [role="navigation"] to the direct child of the horizontal flex shell.
      let wrap = nav;
      while (wrap && wrap.parentElement && wrap.parentElement !== document.body) {
        const parent = wrap.parentElement;
        const siblings = parent.children || [];
        let hasMainSibling = false;
        for (const sib of siblings) {
          if (sib === wrap) continue;
          const r = typeof sib.getBoundingClientRect === "function" ? sib.getBoundingClientRect() : null;
          if ((r && r.width > 300) || sib.querySelector?.('[data-testid="pane-titlebar-toolbar"], main, [role="main"]')) {
            hasMainSibling = true;
            break;
          }
        }
        if (hasMainSibling) {
          const isUnsafeShell =
            parent === document.body ||
            parent === document.documentElement ||
            parent.id === "root" ||
            parent.getAttribute?.("role") === "dialog";
          let isHorizontalShell = parent.getAttribute?.("data-testid") === "sidebar-split";
          if (!isHorizontalShell && typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
            try {
              const pStyle = window.getComputedStyle(parent);
              const display = String(pStyle?.display || "");
              const flexDir = String(pStyle?.flexDirection || "");
              if ((display.includes("flex") && flexDir.startsWith("row")) || display.includes("grid")) {
                isHorizontalShell = true;
              }
            } catch (_err) {}
          } else if (!isHorizontalShell) {
            isHorizontalShell = true;
          }
          if (!isUnsafeShell && !isHorizontalShell) {
            for (const sib of siblings) {
              if (sib === wrap) continue;
              if (sib.querySelector?.('[data-testid="pane-titlebar-toolbar"], main, [role="main"]')) {
                isHorizontalShell = true;
                break;
              }
            }
          }
          if (!isUnsafeShell && isHorizontalShell && parent.dataset && parent.dataset.agyNativeShell !== "1") {
            parent.dataset.agyNativeShell = "1";
          }
          if (wrap.dataset && wrap.dataset.agyNativeSidebarWrap !== "1") wrap.dataset.agyNativeSidebarWrap = "1";
          const nextSib = wrap.nextElementSibling;
          if (nextSib && nextSib.dataset) {
            const nr = typeof nextSib.getBoundingClientRect === "function" ? nextSib.getBoundingClientRect() : null;
            const nCls = String(nextSib.className || "");
            if (((nr && nr.width <= 12) || /w-\[1px\]|resize/i.test(nCls)) && nextSib.dataset.agyNativeSidebarResizer !== "1") {
              nextSib.dataset.agyNativeSidebarResizer = "1";
            }
          }
          cachedSidebarShell = { shell: !isUnsafeShell && isHorizontalShell ? parent : null, wrap, nav };
          return cachedSidebarShell;
        }
        wrap = parent;
      }
      if (nav.dataset && nav.dataset.agyNativeSidebarWrap !== "1") nav.dataset.agyNativeSidebarWrap = "1";
      cachedSidebarShell = { shell: nav.parentElement || null, wrap: nav, nav };
      return cachedSidebarShell;
    }

    function getNativeSidebarElements() {
      const found = [];
      const seen = new Set();
      const selector =
        '[role="navigation"][aria-label="Sidebar"], [data-agy-native-sidebar-wrap="1"], [data-sidebar-section-id], aside';
      let nodes = [];
      try {
        nodes = document.querySelectorAll(selector);
      } catch (_err) {
        return [];
      }
      for (const el of nodes) {
        if (!el || seen.has(el)) continue;
        if (
          el.id === ROOT_ID ||
          el.id === RESTORE_PILL_ID ||
          el.id === CONTEXT_MENU_ID ||
          (rootEl && rootEl.contains(el)) ||
          (menuEl && menuEl.contains(el))
        ) {
          continue;
        }
        seen.add(el);
        found.push(el);
      }
      return found;
    }

    function extractFolderHint(el) {
      let cur = el;
      for (let depth = 0; depth < 6 && cur; depth += 1) {
        const attrFolder =
          cur.getAttribute?.("data-folder") || cur.getAttribute?.("data-project") || "";
        if (attrFolder.trim()) return attrFolder.trim();
        let prev = cur.previousElementSibling;
        while (prev) {
          const tag = String(prev.tagName || "").toUpperCase();
          if (tag === "H2" || tag === "H3" || tag === "H4" || tag === "HEADER") {
            const text = String(prev.textContent || "").trim();
            if (text && text.length <= 64) return text;
          }
          const heading = prev.querySelector?.("h2, h3, h4");
          if (heading) {
            const text = String(heading.textContent || "").trim();
            if (text && text.length <= 64) return text;
          }
          prev = prev.previousElementSibling;
        }
        cur = cur.parentElement;
      }
      return "";
    }

    function isInsidePinnedSidebarSection(row) {
      const section = row?.closest?.("[data-sidebar-section-id]");
      if (section) {
        const secId = String(section.getAttribute?.("data-sidebar-section-id") || "").trim().toLowerCase();
        if (secId.includes("pinned")) return true;
        if (
          secId.includes("unread") ||
          secId.includes("recent") ||
          secId.includes("archived") ||
          secId.includes("project")
        ) {
          return false;
        }
      }
      let cur = row;
      for (let depth = 0; depth < 8 && cur; depth += 1) {
        let prev = cur.previousElementSibling;
        while (prev) {
          const text = String(prev.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (text === "pinned") return true;
          if (text === "unread" || text === "recent" || text === "archived" || text === "projects") {
            return false;
          }
          // Skip full section containers holding conversation rows so a prior Pinned section never marks later unpinned sections as pinned.
          if (
            prev.querySelector?.('[data-testid="conversation-row-sidebar"], [data-sidebar-row-id]')
          ) {
            prev = prev.previousElementSibling;
            continue;
          }
          const heading = prev.querySelector?.("h2, h3, h4, [role='heading']");
          if (heading) {
            const ht = String(heading.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
            if (ht === "pinned") return true;
            if (ht === "unread" || ht === "recent" || ht === "archived" || ht === "projects") {
              return false;
            }
          }
          prev = prev.previousElementSibling;
        }
        if (cur.getAttribute?.("role") === "navigation") break;
        cur = cur.parentElement;
      }
      return false;
    }

    const hiddenSidebarPinnedNodes = new Set();

    function markHiddenSidebarPinned(el) {
      if (!el) return;
      el.setAttribute?.("data-agy-hidden-sidebar-pinned", "1");
      hiddenSidebarPinnedNodes.add(el);
    }

    function clearHiddenSidebarPinned() {
      for (const el of hiddenSidebarPinnedNodes) {
        el?.removeAttribute?.("data-agy-hidden-sidebar-pinned");
      }
      hiddenSidebarPinnedNodes.clear();
      if (typeof document.querySelectorAll !== "function") return;
      try {
        for (const el of document.querySelectorAll("[data-agy-hidden-sidebar-pinned]")) {
          el.removeAttribute?.("data-agy-hidden-sidebar-pinned");
        }
      } catch (_err) {
        // Ignore selector failures in minimal synthetic DOMs.
      }
    }

    function isPinnedHeadingElement(el) {
      if (!el || typeof el.getAttribute !== "function") return false;
      const text = String(el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (text === "pinned") return true;
      if (!text || text.length > 48) return false;
      if (
        el.querySelector?.(
          '[data-testid="conversation-row-sidebar"], [data-sidebar-row-id], a[href*="/c/"], #agy-sidebar-profile-bar'
        )
      ) {
        return false;
      }
      const heading = el.querySelector?.("h2, h3, h4, [role='heading']");
      if (heading) {
        const ht = String(heading.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (ht === "pinned") return true;
      }
      return false;
    }

    function hasNonPinnedSectionHeading(el) {
      if (!el || typeof el.querySelectorAll !== "function") return false;
      try {
        const headings = el.querySelectorAll("h2, h3, h4, [role='heading']");
        for (const h of headings) {
          const ht = String(h?.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (
            ht === "unread" ||
            ht === "recent" ||
            ht === "archived" ||
            ht === "projects" ||
            ht === "conversations"
          ) {
            return true;
          }
        }
      } catch (_err) {
        return false;
      }
      return false;
    }

    function isSidebarScrollContainer(el) {
      if (!el) return false;
      const cls = String(el.className || "");
      if (/\boverflow(?:-[xy])?-(?:auto|scroll)\b/.test(cls)) return true;
      try {
        const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(el) : null;
        if (cs && (cs.overflowY === "auto" || cs.overflowY === "scroll")) return true;
      } catch (_err) {
        // Ignore computed-style errors in minimal synthetic DOMs.
      }
      return false;
    }

    function isVirtualizedListContainer(el) {
      if (!el) return false;
      if (isSidebarScrollContainer(el)) return true;
      if (el.parentElement && isSidebarScrollContainer(el.parentElement)) return true;
      const h = String(el.style?.height || "").trim();
      if (/^\d+(?:\.\d+)?px$/.test(h)) return true;
      return false;
    }

    function syncNativeSidebarPinnedVisibility(nativeRows) {
      if (!state.tabBarEnabled) {
        clearHiddenSidebarPinned();
        return;
      }
      const rows = Array.isArray(nativeRows) ? nativeRows : [];
      const pinnedRows = [];
      const nextHidden = new Set();
      for (const row of rows) {
        if (!row) continue;
        const rowPinned =
          row.getAttribute?.("data-pinned") === "true" || isInsidePinnedSidebarSection(row);
        if (rowPinned) {
          nextHidden.add(row);
          pinnedRows.push(row);
        }
      }
      for (const row of pinnedRows) {
        let cur = row;
        for (let depth = 0; depth < 4 && cur && cur !== document.body; depth += 1) {
          if (
            cur.getAttribute?.("role") === "navigation" ||
            String(cur.tagName || "").toUpperCase() === "ASIDE" ||
            cur.getAttribute?.("data-agy-native-sidebar-wrap") === "1" ||
            (depth > 0 && isVirtualizedListContainer(cur))
          ) {
            break;
          }
          const prev = cur.previousElementSibling;
          if (prev && isPinnedHeadingElement(prev)) {
            nextHidden.add(prev);
          }
          if (depth > 0 && typeof cur.querySelectorAll === "function") {
            const innerRows = Array.from(
              cur.querySelectorAll('[data-testid="conversation-row-sidebar"], [data-sidebar-row-id]')
            );
            const allPinned =
              innerRows.length > 0 && innerRows.every((r) => nextHidden.has(r));
            const hasFooter =
              Boolean(cur.querySelector?.("#agy-sidebar-profile-bar")) ||
              /ssh:\s*\S+/i.test(String(cur.textContent || ""));
            const curSecId = String(cur.getAttribute?.("data-sidebar-section-id") || "")
              .trim()
              .toLowerCase();
            const isExplicitPinnedSection = curSecId.includes("pinned");
            const elementChildren = Array.from(cur.children || []).filter((child) => {
              const tag = String(child?.tagName || "").toUpperCase();
              return tag !== "SCRIPT" && tag !== "STYLE";
            });
            const allChildrenPinned =
              elementChildren.length > 0 &&
              elementChildren.every((child) => nextHidden.has(child) || isPinnedHeadingElement(child));
            const hasNonPinnedNestedSection = Boolean(
              cur.querySelector?.('[data-sidebar-section-id]:not([data-sidebar-section-id*="pinned" i])')
            );
            if (isExplicitPinnedSection && !hasFooter && !hasNonPinnedNestedSection) {
              nextHidden.add(cur);
            } else if (
              allPinned &&
              !hasFooter &&
              !hasNonPinnedSectionHeading(cur) &&
              allChildrenPinned
            ) {
              nextHidden.add(cur);
            } else {
              break;
            }
          }
          cur = cur.parentElement;
        }
      }
      // Sweep DOM as well as our in-memory set so stale attributes stamped before a hot-reload never stay hidden.
      if (typeof document.querySelectorAll === "function") {
        try {
          for (const el of document.querySelectorAll("[data-agy-hidden-sidebar-pinned]")) {
            if (!nextHidden.has(el)) {
              el?.removeAttribute?.("data-agy-hidden-sidebar-pinned");
              hiddenSidebarPinnedNodes.delete(el);
            }
          }
        } catch (_err) {
          // Ignore selector failures in minimal synthetic DOMs.
        }
      }
      // Diff-update attributes so pinned rows never flash visible for a frame during refresh.
      for (const el of [...hiddenSidebarPinnedNodes]) {
        if (!nextHidden.has(el)) {
          el?.removeAttribute?.("data-agy-hidden-sidebar-pinned");
          hiddenSidebarPinnedNodes.delete(el);
        }
      }
      for (const el of nextHidden) {
        if (el.getAttribute?.("data-agy-hidden-sidebar-pinned") !== "1") {
          markHiddenSidebarPinned(el);
        } else {
          hiddenSidebarPinnedNodes.add(el);
        }
      }
    }

    function discoverTabsFromDom() {
      const mmInfo = getEffectiveMultiMonitor();
      const observerActive = Boolean(unsubBodyChildList || unsubBodyAttributes || observer);
      const pathnameNow = window.location?.pathname || "";
      const sharedRef = mmInfo.active && mmInfo.windowRole === "secondary" ? (sharedTabsSnapshot || null) : null;
      const domCacheKey = observerActive
        ? `${sidebarDomVersion}|${lsConvVersion}|${pendingOpsVersion}|${pathnameNow}|${mmInfo.active ? 1 : 0}|${mmInfo.windowRole}|${mmInfo.swapMonitors ? 1 : 0}|${sharedRef?.updatedAt || 0}`
        : "";
      if (observerActive && cachedDomTabs !== null && cachedDomTabsKey === domCacheKey) {
        if (lastTitleFetchAt === 0 || Date.now() - lastTitleFetchAt >= TITLE_FETCH_INTERVAL_MS) {
          maybeFetchConversations(cachedDomTabs);
        }
        return cachedDomTabs;
      }

      const activeIds = new Set(parseConvIdsFromPathname(pathnameNow));
      const lsById = new Map();
      for (const conv of lsConversations) {
        if (conv && conv.id) lsById.set(conv.id, conv);
      }
      const tabs = [];
      const seen = new Set();
      let cacheDirty = seedTitleCacheFromMultiMonitor();

      // Primary path: Antigravity sidebar conversation rows.
      let nativeRows = [];
      try {
        nativeRows = Array.from(
          document.querySelectorAll('[data-testid="conversation-row-sidebar"], [data-sidebar-row-id]')
        );
      } catch (_err) {
        nativeRows = [];
      }
      syncNativeSidebarPinnedVisibility(nativeRows);
      for (const row of nativeRows) {
        if (!row) continue;
        const link = row.querySelector?.('a[href*="/c/"]');
        const rowHref = String(link?.getAttribute?.("href") || "");
        if (rowHref && /(?:subagent_convo__|subagent=)/i.test(rowHref)) continue;
        let id =
          normalizeId(row.getAttribute?.("data-cascade-id")) ||
          normalizeId(row.getAttribute?.("data-conv-id")) ||
          normalizeId(row.getAttribute?.("data-conversation-id"));
        if (!id && link) {
          const parsed = parseConvIdsFromPathname(link.getAttribute?.("href") || "");
          if (parsed.length > 0) id = parsed[0];
        }
        if (!id) {
          id = normalizeId(row.getAttribute?.("data-sidebar-row-id"));
        }
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const lsConv = lsById.get(id);
        const rowAge = extractRowAgeText(row);
        const updatedAt = Number(lsConv?.updatedAt || rowAge.updatedAt || knownPinnedTabs.get(id)?.updatedAt || 0);
        const ageText = rowAge.ageText || (updatedAt > 0 ? formatCompactAge(updatedAt) : "");
        const attrTitle =
          (link && (link.getAttribute?.("aria-label") || link.getAttribute?.("title"))) ||
          row.getAttribute?.("aria-label") ||
          row.getAttribute?.("title") ||
          "";
        // Exclude the age badge element before falling back to row.textContent so "lil xan" + "now" never glues into "lil xannow".
        const rawTitle = attrTitle || extractRowTitleExcluding(row, rowAge.ageEl);
        // Sidebar row.textContent can glue the age badge directly onto the title (e.g. "lil xan4m").
        const cleanedTitle = stripTrailingAgeFromTitle(rawTitle, rowAge.ageText || ageText);
        let title = cleanedTitle;
        if (isRealTitle(cleanedTitle)) {
          if (cacheTabTitle(id, cleanedTitle)) cacheDirty = true;
        } else if (lsConv && isRealTitle(lsConv.title)) {
          title = lsConv.title;
          if (cacheTabTitle(id, lsConv.title)) cacheDirty = true;
        } else {
          title = stripTrailingAgeFromTitle(titleCache.get(id) || cleanedTitle || `Chat ${id.slice(0, 6)}`, ageText);
        }
        const isRunning = Boolean(
          lsConv?.running ||
            row.getAttribute?.("data-running") === "true" ||
            row.getAttribute?.("data-running") === "1" ||
            row.querySelector?.(
              '[data-agent-state-caret], [data-running="true"], [data-running="1"], .animate-spin, [class*="spinner" i]'
            )
        );
        const hasTasks = Boolean(
          lsConv?.hasTasks ||
            row.querySelector?.(
              '[data-testid="status-task-running"], [data-testid*="terminal" i], [aria-label*="terminal" i], [aria-label*="background task" i]'
            )
        );
        const isUnread = Boolean(
          !isRunning &&
            row.querySelector?.('[data-testid="status-unread-dot"]')
        );
        const isActive = Boolean(
          activeIds.has(id) ||
            row.getAttribute?.("data-selected") === "true" ||
            row.getAttribute?.("data-active") === "true" ||
            (link && link.getAttribute?.("aria-current") === "page")
        );
        const pendingRem = getPendingRemoval(id);
        if (pendingRem && (pendingRem.kind === "archive" || pendingRem.kind === "delete")) {
          continue;
        }
        const isPinned = Boolean(
          !pendingRem &&
            !isLocallyUnpinned(id, lsConv) &&
            (lsConv?.pinned ||
              row.getAttribute?.("data-pinned") === "true" ||
              isInsidePinnedSidebarSection(row) ||
              knownPinnedTabs.has(id))
        );
        const folderPath = extractFolderHint(row) || lsConv?.projectId || "";
        tabs.push({
          id,
          title,
          active: isActive,
          running: isRunning,
          hasTasks,
          unread: isUnread,
          pinned: isPinned,
          updatedAt,
          ageText,
          folderPath,
        });
      }

      const sidebars = getNativeSidebarElements();
      for (const sidebar of sidebars) {
        let items = [];
        try {
          items = sidebar.querySelectorAll(
            'a[href*="/c/"], [data-conv-id], [data-conversation-id]'
          );
        } catch (_err) {
          continue;
        }
        for (const el of items) {
          let id =
            normalizeId(el.getAttribute?.("data-conv-id")) ||
            normalizeId(el.getAttribute?.("data-conversation-id"));
          if (!id) {
            const href = el.getAttribute?.("href") || "";
            const parsed = parseConvIdsFromPathname(href);
            if (parsed.length > 0) id = parsed[0];
          }
          if (!id || seen.has(id)) continue;
          seen.add(id);

          const lsConv = lsById.get(id);
          const known = knownPinnedTabs.get(id);
          const rowAge = extractRowAgeText(el);
          const updatedAt = Number(lsConv?.updatedAt || rowAge.updatedAt || known?.updatedAt || 0);
          const ageText = rowAge.ageText || (updatedAt > 0 ? formatCompactAge(updatedAt) : "");
          const rawTitle =
            el.getAttribute?.("title") ||
            el.getAttribute?.("aria-label") ||
            extractRowTitleExcluding(el, rowAge.ageEl);
          const cleanedTitle = stripTrailingAgeFromTitle(rawTitle, rowAge.ageText || ageText);
          let title = cleanedTitle;
          if (isRealTitle(cleanedTitle)) {
            if (cacheTabTitle(id, cleanedTitle)) cacheDirty = true;
          } else {
            title = stripTrailingAgeFromTitle(titleCache.get(id) || cleanedTitle || `Chat ${id.slice(0, 6)}`, ageText);
          }
          const isRunning = Boolean(
            lsConv?.running ||
              el.getAttribute?.("data-running") === "true" ||
              el.getAttribute?.("data-running") === "1" ||
              el.querySelector?.(
                '[data-agent-state-caret], [data-running="true"], [data-running="1"], .animate-spin, [class*="spinner" i], [aria-label*="running" i]'
              )
          );
          const hasTasks = Boolean(
            lsConv?.hasTasks ||
              el.querySelector?.(
                '[data-testid="status-task-running"], [data-testid*="terminal" i], [aria-label*="terminal" i], [aria-label*="background task" i]'
              )
          );
          const isUnread = Boolean(
            !isRunning && el.querySelector?.('[data-testid="status-unread-dot"]')
          );
          const isActive = Boolean(
            activeIds.has(id) ||
              el.getAttribute?.("aria-current") === "page" ||
              el.getAttribute?.("data-active") === "true" ||
              el.getAttribute?.("data-active") === "1"
          );
          const pendingRem = getPendingRemoval(id);
          if (pendingRem && (pendingRem.kind === "archive" || pendingRem.kind === "delete")) {
            continue;
          }
          const isPinned = Boolean(
            !pendingRem &&
              !isLocallyUnpinned(id, lsConv) &&
              (lsConv?.pinned ||
                el.getAttribute?.("data-pinned") === "true" ||
                isInsidePinnedSidebarSection(el) ||
                Boolean(known))
          );
          const folderPath = extractFolderHint(el) || lsConv?.projectId || known?.folderPath || "";
          tabs.push({
            id,
            title,
            active: isActive,
            running: isRunning,
            hasTasks,
            unread: isUnread,
            pinned: isPinned,
            updatedAt,
            ageText,
            folderPath,
          });
        }
      }

      const activeList = [...activeIds];
      let focusId = activeList.length === 1 ? activeList[0] : "";
      if (!focusId && activeList.length === 0) {
        const activeTabs = tabs.filter((t) => t.active);
        if (activeTabs.length === 1) focusId = activeTabs[0].id;
      }
      if (focusId) {
        const liveTitle = extractActivePaneTitle();
        if (liveTitle && cacheTabTitle(focusId, liveTitle)) {
          cacheDirty = true;
        }
        if (liveTitle) {
          const existing = tabs.find((t) => t.id === focusId);
          if (existing && !isRealTitle(existing.title)) {
            existing.title = liveTitle;
          }
        }
      }

      // Seed from ListConversations so top/bottom tabs always show real chats, titles, and pins
      // even when the native sidebar is hidden or on Monitor 2.
      for (const conv of lsConversations) {
        if (!conv || !conv.id || seen.has(conv.id)) continue;
        seen.add(conv.id);
        const title = isRealTitle(conv.title)
          ? conv.title
          : titleCache.get(conv.id) || `Chat ${conv.id.slice(0, 6)}`;
        const updatedAt = Number(conv.updatedAt || 0);
        tabs.push({
          id: conv.id,
          title,
          active: activeIds.has(conv.id),
          running: Boolean(conv.running),
          hasTasks: Boolean(conv.hasTasks),
          unread: false,
          pinned: Boolean(conv.pinned),
          updatedAt,
          ageText: updatedAt > 0 ? formatCompactAge(updatedAt) : "",
          folderPath: conv.projectId || "",
        });
      }

      // Keep known pinned tabs intact when sidebar DOM is collapsed/virtualized or older than ListConversations pageSize.
      for (const [pid, known] of knownPinnedTabs.entries()) {
        if (seen.has(pid)) continue;
        if (getPendingRemoval(pid)) continue;
        const lsConv = lsById.get(pid);
        if (lsConv && !lsConv.pinned) continue;
        if (isLocallyUnpinned(pid, lsConv)) continue;
        seen.add(pid);
        const updatedAt = Number(lsConv?.updatedAt || known.updatedAt || 0);
        tabs.push({
          ...known,
          active: activeIds.has(pid),
          running: Boolean(lsConv ? lsConv.running : known.running),
          hasTasks: Boolean(lsConv ? lsConv.hasTasks : known.hasTasks),
          pinned: true,
          updatedAt,
          ageText: updatedAt > 0 ? formatCompactAge(updatedAt) : known.ageText || "",
        });
      }

      // Append activeIds fallback AFTER lsConversations and knownPinnedTabs so clicking a tab
      // never pushes it to slot 0 when sidebar DOM rows are missing.
      for (const activeId of activeIds) {
        if (!seen.has(activeId)) {
          seen.add(activeId);
          const lsConv = lsById.get(activeId);
          const known = knownPinnedTabs.get(activeId);
          const title =
            (lsConv && isRealTitle(lsConv.title) ? lsConv.title : "") ||
            (known && isRealTitle(known.title) ? known.title : "") ||
            titleCache.get(activeId) ||
            `Chat ${activeId.slice(0, 6)}`;
          const updatedAt = Number(lsConv?.updatedAt || known?.updatedAt || 0);
          tabs.push({
            id: activeId,
            title,
            active: true,
            running: Boolean(lsConv ? lsConv.running : known?.running),
            hasTasks: Boolean(lsConv ? lsConv.hasTasks : known?.hasTasks),
            unread: Boolean(known?.unread && !(lsConv?.running)),
            pinned: Boolean(lsConv ? lsConv.pinned : known),
            updatedAt,
            ageText: updatedAt > 0 ? formatCompactAge(updatedAt) : known?.ageText || "",
            folderPath: lsConv?.projectId || known?.folderPath || "",
          });
        }
      }

      if (cacheDirty) {
        persistTitleCache();
      }
      maybeFetchConversations(tabs);
      // Reserve the browser tab bar strictly for Antigravity's pinned conversations.
      const localPinned = tabs.filter((t) => Boolean(t.pinned) && !getPendingRemoval(t.id));
      for (const pt of localPinned) {
        const pid = normalizeId(pt.id);
        if (pid) knownPinnedTabs.set(pid, { ...pt, id: pid, pinned: true });
      }
      persistKnownPinnedTabs();
      if (mmInfo.active && mmInfo.windowRole === "secondary") {
        const shared = sharedTabsSnapshot || loadSharedTabs();
        if (shared && Array.isArray(shared.tabs) && (shared.tabs.length > 0 || localPinned.length === 0)) {
          const localById = new Map();
          for (const t of tabs) localById.set(normalizeId(t.id), t);
          const mergedShared = shared.tabs
            .filter((st) => !getPendingRemoval(st.id) && !isLocallyUnpinned(st.id, localById.get(st.id)))
            .map((st) => {
            const local = localById.get(st.id);
            const title =
              local && isRealTitle(local.title)
                ? local.title
                : isRealTitle(st.title)
                  ? st.title
                  : titleCache.get(st.id) || `Chat ${st.id.slice(0, 6)}`;
            return {
              ...st,
              title,
              active: activeIds.has(st.id),
              running: Boolean(local ? local.running : st.running),
              unread: Boolean(local ? local.unread : st.unread),
              pinned: true,
              folderPath: local?.folderPath || st.folderPath || "",
            };
          });
          if (observerActive) {
            cachedDomTabs = mergedShared;
            cachedDomTabsKey = domCacheKey;
          }
          return mergedShared;
        }
      }
      if (observerActive) {
        cachedDomTabs = localPinned;
        cachedDomTabsKey = domCacheKey;
      }
      return localPinned;
    }

    function getEffectiveMultiMonitor() {
      const src =
        (dataOverride && isPlainObject(dataOverride.multiMonitor)
          ? dataOverride.multiMonitor
          : null) ||
        (isPlainObject(multiMonitorInfo) ? multiMonitorInfo : null) ||
        {};
      const active = Boolean(src.active);
      const enabled = Boolean(src.enabled);
      const tabMonitors = isPlainObject(src.tabMonitors) ? src.tabMonitors : {};
      const windowRole =
        src.windowRole === "primary" || src.windowRole === "secondary" ? src.windowRole : "";
      const swapMonitors = Boolean(src.swapMonitors);
      const bounds = isPlainObject(src.bounds) ? src.bounds : null;
      const displays = Array.isArray(src.displays) ? src.displays : [];
      return { active, enabled, tabMonitors, windowRole, swapMonitors, bounds, displays };
    }

    function getEffectiveProfile() {
      let cbProfile = null;
      if (typeof callbacks.getProfileSummary === "function") {
        try {
          const res = callbacks.getProfileSummary();
          if (isPlainObject(res)) cbProfile = res;
        } catch (_err) {
          cbProfile = null;
        }
      }
      const src =
        (dataOverride && isPlainObject(dataOverride.profile) ? dataOverride.profile : null) ||
        (isPlainObject(profileInfo) ? profileInfo : null) ||
        cbProfile ||
        {};
      const name = String(src.name || src.displayName || "Darcy Reed").trim() || "Darcy Reed";
      const rawPlan = String(src.plan || src.planLabel || "Ultra").trim();
      const plan = rawPlan ? rawPlan.replace(/^\u00b7\s*/, "") : "Ultra";
      const avatarUrl = String(src.avatarUrl || "").trim();
      const initial =
        String(src.initial || name.charAt(0) || "D")
          .trim()
          .charAt(0)
          .toUpperCase() || "D";
      return { name, plan, avatarUrl, initial };
    }

    function getEffectiveTabs() {
      if (dataOverride && Array.isArray(dataOverride.tabs)) {
        return dataOverride.tabs.filter((t) => isPlainObject(t) && normalizeId(t.id));
      }
      return discoverTabsFromDom();
    }

    function getMonogram(title) {
      const clean = String(title || "")
        .replace(/[^a-zA-Z0-9\s]/g, " ")
        .trim();
      if (!clean) return "C";
      const parts = clean.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
      }
      return parts[0].slice(0, 2).toUpperCase();
    }

    function clearDropIndicators() {
      if (!rootEl) return;
      for (const el of rootEl.querySelectorAll("[data-drop-pos]")) {
        el.removeAttribute("data-drop-pos");
      }
      for (const el of rootEl.querySelectorAll("[data-drop-target]")) {
        el.removeAttribute("data-drop-target");
      }
      for (const el of rootEl.querySelectorAll(".agy-tab--dragging")) {
        el.classList.remove("agy-tab--dragging");
      }
    }

    function getCurrentNonPinnedTabIds() {
      const pinnedSet = new Set(state.pinnedIds);
      const ids = [];
      for (const id of state.tabOrder) {
        if (!pinnedSet.has(id) && !ids.includes(id)) ids.push(id);
      }
      for (const tab of lastRenderedTabs) {
        const id = normalizeId(tab.id);
        if (id && !pinnedSet.has(id) && !ids.includes(id)) ids.push(id);
      }
      return ids;
    }

    function getDropPlacement(ev, el) {
      const rect = el.getBoundingClientRect();
      const horizontal = state.tabBarEnabled
        ? state.tabBarPosition === "top" || state.tabBarPosition === "bottom"
        : state.position === "top" || state.position === "bottom";
      if (horizontal) {
        return ev.clientX >= rect.left + rect.width / 2 ? "after" : "before";
      }
      return ev.clientY >= rect.top + rect.height / 2 ? "after" : "before";
    }

    function publishDragState(convId) {
      const id = normalizeId(convId);
      if (!id) return;
      const localOrigin =
        typeof window !== "undefined" && window.location && window.location.origin
          ? String(window.location.origin)
          : "";
      const payload = {
        convId: id,
        sourceRole: getEffectiveMultiMonitor().windowRole,
        startedAt: Date.now(),
        ...(localOrigin ? { origin: localOrigin } : {}),
      };
      remoteDragState = payload;
      try {
        window.localStorage?.setItem(DRAG_STATE_KEY, JSON.stringify(payload));
      } catch (_err) {
        // Ignore storage errors.
      }
      postMmSyncMessage({ type: "tab-drag", payload });
    }

    function clearCrossWindowDragState() {
      remoteDragState = null;
      try {
        window.localStorage?.removeItem(DRAG_STATE_KEY);
      } catch (_err) {
        // Ignore storage errors.
      }
      postMmSyncMessage({ type: "tab-drag-end", payload: {} });
    }

    let lastDragStorageRaw = "";
    let lastDragStorageParsed = null;

    function loadCrossWindowDragConvId() {
      const now = Date.now();
      const localOrigin =
        typeof window !== "undefined" && window.location && window.location.origin && window.location.origin !== "null"
          ? String(window.location.origin)
          : "";
      const matchesOrigin = (obj) => {
        const remoteOrigin = obj && typeof obj.origin === "string" ? obj.origin.trim() : "";
        if (!remoteOrigin || !localOrigin) return true;
        return remoteOrigin === localOrigin;
      };
      if (
        remoteDragState &&
        remoteDragState.convId &&
        now - Number(remoteDragState.startedAt || 0) <= DRAG_STATE_TTL_MS &&
        matchesOrigin(remoteDragState)
      ) {
        return normalizeId(remoteDragState.convId);
      }
      try {
        const raw = window.localStorage?.getItem(DRAG_STATE_KEY);
        if (!raw) {
          lastDragStorageRaw = "";
          lastDragStorageParsed = null;
          return "";
        }
        let parsed = lastDragStorageParsed;
        if (raw !== lastDragStorageRaw) {
          lastDragStorageRaw = raw;
          parsed = JSON.parse(raw);
          lastDragStorageParsed = parsed;
        }
        if (
          parsed &&
          parsed.convId &&
          now - Number(parsed.startedAt || 0) <= DRAG_STATE_TTL_MS &&
          matchesOrigin(parsed)
        ) {
          remoteDragState = parsed;
          return normalizeId(parsed.convId);
        }
      } catch (_err) {
        lastDragStorageRaw = "";
        lastDragStorageParsed = null;
        // Ignore malformed drag state.
      }
      return "";
    }

    function readDraggedConvId(ev) {
      if (dragState && dragState.convId) return dragState.convId;
      try {
        const custom = normalizeId(ev?.dataTransfer?.getData?.("application/x-agy-conv-id"));
        if (custom) return custom;
      } catch (_err) {}
      try {
        const plain = normalizeId(ev?.dataTransfer?.getData?.("text/plain"));
        if (plain) return plain;
      } catch (_err) {}
      return loadCrossWindowDragConvId();
    }

    let cachedSidebarOrderRaw = null;
    let cachedSidebarOrderList = null;

    function loadSidebarOrder() {
      try {
        const raw = window.localStorage?.getItem(SIDEBAR_ORDER_KEY);
        if (!raw) {
          cachedSidebarOrderRaw = "";
          cachedSidebarOrderList = [];
          return [];
        }
        if (raw === cachedSidebarOrderRaw && Array.isArray(cachedSidebarOrderList)) {
          return cachedSidebarOrderList.slice();
        }
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? uniqueStringList(parsed) : [];
        cachedSidebarOrderRaw = raw;
        cachedSidebarOrderList = list;
        return list.slice();
      } catch (_err) {
        return [];
      }
    }

    const SIDEBAR_ORDER_UPDATED_AT_KEY = "agy.sidebarOrderUpdatedAt.v1";

    function loadSidebarOrderUpdatedAt() {
      try {
        const raw = window.localStorage?.getItem(SIDEBAR_ORDER_UPDATED_AT_KEY);
        const ts = Number(raw);
        return Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : 0;
      } catch (_err) {
        return 0;
      }
    }

    function saveSidebarOrder(ids, opts = {}) {
      const clean = uniqueStringList(ids);
      const ts =
        Number.isFinite(Number(opts.updatedAt)) && Number(opts.updatedAt) > 0
          ? Math.floor(Number(opts.updatedAt))
          : Date.now();
      try {
        const serialized = JSON.stringify(clean);
        cachedSidebarOrderRaw = serialized;
        cachedSidebarOrderList = clean.slice();
        window.localStorage?.setItem(SIDEBAR_ORDER_KEY, serialized);
        window.localStorage?.setItem(SIDEBAR_ORDER_UPDATED_AT_KEY, String(ts));
      } catch (_err) {
        // Ignore storage errors.
      }
      if (opts.syncRemote !== false) {
        try {
          const bridge = window.agyAccountBridge;
          if (bridge && typeof bridge.saveConfig === "function") {
            void Promise.resolve(
              bridge.saveConfig({ sidebarOrder: clean, sidebarOrderUpdatedAt: ts })
            ).catch(() => {});
          }
        } catch (_err) {
          // Ignore bridge errors so local UI stays responsive.
        }
      }
    }

    function onConfigTabStripSync(ev) {
      const detail = ev?.detail;
      if (!isPlainObject(detail)) return;
      if (isPlainObject(detail.tabStrip)) {
        const incoming = sanitizeTabStripState(detail.tabStrip);
        const localTs = Number(state?.updatedAt) || 0;
        const incomingTs = Number(incoming?.updatedAt) || 0;
        const shouldApply =
          (incomingTs > 0 && incomingTs > localTs) ||
          (localTs === 0 && incoming.tabOrder.length > 0 && state.tabOrder.length === 0);
        if (shouldApply) {
          try {
            window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(incoming));
          } catch (_err) {}
          commitState(incoming, { persist: false, notify: false });
        }
      }
      if (Array.isArray(detail.sidebarOrder)) {
        const incomingOrder = uniqueStringList(detail.sidebarOrder);
        const localOrderTs = loadSidebarOrderUpdatedAt();
        const incomingOrderTs =
          Number.isFinite(Number(detail.sidebarOrderUpdatedAt)) && Number(detail.sidebarOrderUpdatedAt) > 0
            ? Math.floor(Number(detail.sidebarOrderUpdatedAt))
            : 0;
        const localOrder = loadSidebarOrder();
        const shouldApplyOrder =
          (incomingOrderTs > 0 && incomingOrderTs > localOrderTs) ||
          (localOrderTs === 0 && incomingOrder.length > 0 && localOrder.length === 0);
        if (shouldApplyOrder) {
          saveSidebarOrder(incomingOrder, { updatedAt: incomingOrderTs || Date.now(), syncRemote: false });
          applySidebarOrderToRows(incomingOrder);
        }
      }
    }

    function getPinnedIds() {
      const tabs = getEffectiveTabs().filter((t) => t && t.pinned);
      const ids = [];
      const seen = new Set();
      for (const id of state.tabOrder || []) {
        const clean = normalizeId(id);
        if (clean && tabs.some((t) => normalizeId(t.id) === clean) && !seen.has(clean)) {
          seen.add(clean);
          ids.push(clean);
        }
      }
      for (const tab of tabs) {
        const clean = normalizeId(tab.id);
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          ids.push(clean);
        }
      }
      return ids;
    }

    let suppressNextClickUntil = 0;
    let tabDragActive = false;

    function applyActiveTabOptimistic(convIdOrIds) {
      if (!rootEl) return false;
      const matchSet = new Set();
      if (Array.isArray(convIdOrIds) || convIdOrIds instanceof Set) {
        for (const item of convIdOrIds) {
          const id = normalizeId(item);
          if (id) matchSet.add(id);
        }
      } else {
        const id = normalizeId(convIdOrIds);
        if (id) matchSet.add(id);
      }
      if (matchSet.size === 0) return false;
      let matchedAny = false;
      let changedAny = false;
      const tabs = tabRefsById.size > 0
        ? Array.from(tabRefsById.values(), (entry) => entry?.el).filter(Boolean)
        : rootEl.querySelectorAll?.(".agy-tab") || [];
      for (const el of tabs) {
        const isMatch = matchSet.has(el.dataset?.convId || "");
        if (isMatch) matchedAny = true;
        const nextActive = isMatch ? "1" : "0";
        if (el.dataset.active !== nextActive) {
          el.dataset.active = nextActive;
          el.setAttribute("aria-selected", isMatch ? "true" : "false");
          changedAny = true;
        }
      }
      if (changedAny && typeof window.__agyBackgrounds?.pauseFor === "function") {
        window.__agyBackgrounds.pauseFor(350);
      }
      return matchedAny;
    }

    function onDocumentSidebarClick(ev) {
      const t = ev?.target;
      if (!t || typeof t.closest !== "function") return;
      if (rootEl && rootEl.contains?.(t)) return;
      const row = t.closest(
        '[data-testid="conversation-row-sidebar"], [data-sidebar-row-id], [data-cascade-id]'
      );
      if (!row) return;
      const raw =
        row.getAttribute?.("data-conversation-id") ||
        row.getAttribute?.("data-cascade-id") ||
        row.getAttribute?.("data-thread-id") ||
        row.getAttribute?.("data-sidebar-row-id") ||
        row.id ||
        "";
      const m = String(raw).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (m) {
        applyActiveTabOptimistic(m[0].toLowerCase());
      } else if (typeof window.__agyBackgrounds?.pauseFor === "function") {
        window.__agyBackgrounds.pauseFor(350);
      }
    }

    function handleSelectTab(tab, ev) {
      if (Date.now() < suppressNextClickUntil) {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
        return;
      }
      applyActiveTabOptimistic(tab.id);
      if (typeof callbacks.onSelectTab === "function") {
        callbacks.onSelectTab(tab.id, tab, ev);
        return;
      }
      if (typeof callbacks.openConversation === "function") {
        callbacks.openConversation(tab.id, tab, ev);
        return;
      }
      const nextPath = `/c/${encodeURIComponent(tab.id)}`;
      if (window.location?.pathname !== nextPath && window.history?.pushState) {
        window.history.pushState({}, "", nextPath);
        emitRouteChange({ pathname: nextPath, source: "tabStrip:selectTab", tabId: tab.id });
      }
    }

    function handleNewChat() {
      if (typeof callbacks.onNewChat === "function") {
        callbacks.onNewChat();
        return;
      }
      if (typeof callbacks.newConversation === "function") {
        callbacks.newConversation();
        return;
      }
      if (window.history?.pushState) {
        window.history.pushState({}, "", "/");
        emitRouteChange({ pathname: "/", source: "tabStrip:newChat" });
      }
    }

    function syncNativeSidebarPinnedOrder(orderedIds) {
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
      const list = Array.isArray(orderedIds) ? orderedIds.map((x) => normalizeId(x)).filter(Boolean) : [];
      if (list.length === 0) return;

      const inputOrderSig = list.join(",");
      if (
        inputOrderSig === lastSyncedPinnedOrderSig &&
        sidebarDomVersion === lastSyncedPinnedOrderDomVer &&
        lastSyncedPinnedContainer &&
        lastSyncedPinnedContainer.isConnected !== false
      ) {
        return;
      }

      function querySidebarRows() {
        const rowSelector =
          '[data-testid="conversation-row-sidebar"], [data-testid="conversation-list-row"]';
        const fallbackSelector =
          '[data-cascade-id], [data-conv-id], [data-conversation-id]';
        const sidebarRoots = getNativeSidebarElements();
        const collected = [];
        const seenEl = new Set();
        const pushFrom = (root, sel) => {
          if (!root || typeof root.querySelectorAll !== "function") return;
          let found = [];
          try {
            found = Array.from(root.querySelectorAll(sel));
          } catch (_err) {
            found = [];
          }
          for (const el of found) {
            if (!el || seenEl.has(el)) continue;
            seenEl.add(el);
            collected.push(el);
          }
        };
        if (sidebarRoots.length > 0) {
          for (const sr of sidebarRoots) {
            pushFrom(sr, rowSelector);
          }
          if (collected.length === 0) {
            for (const sr of sidebarRoots) {
              pushFrom(sr, fallbackSelector);
            }
          }
          return collected;
        }
        // Synthetic test DOMs may mount rows directly without [role="navigation"]; never match bare [data-cascade-id] globally.
        pushFrom(document, rowSelector);
        return collected;
      }

      function isSafeReorderContainer(container, matchedItems) {
        if (!container) return false;
        if (
          container === document.body ||
          container === document.documentElement ||
          container.getAttribute?.("role") === "navigation" ||
          container.getAttribute?.("role") === "dialog" ||
          container.dataset?.agyNativeShell === "1" ||
          container.dataset?.agyNativeSidebarWrap === "1"
        ) {
          return false;
        }
        const kids = container.children;
        if (kids && kids.length > 0) {
          const allowed = matchedItems instanceof Set ? matchedItems : new Set(matchedItems);
          for (let i = 0; i < kids.length; i += 1) {
            const child = kids[i];
            if (child && !allowed.has(child)) {
              return false;
            }
          }
        }
        if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
          try {
            const flexDir = String(window.getComputedStyle(container)?.flexDirection || "");
            if (flexDir.startsWith("row")) return false;
          } catch (_err) {}
        }
        return true;
      }

      const rows = querySidebarRows();
      if (!rows.length) return;

      const pinnedEntries = [];
      const seenIds = new Set();
      for (const row of rows) {
        if (!row) continue;
        if (rootEl && rootEl.contains?.(row)) continue;
        const id =
          normalizeId(row.getAttribute?.("data-cascade-id")) ||
          normalizeId(row.getAttribute?.("data-conv-id")) ||
          normalizeId(row.getAttribute?.("data-conversation-id"));
        if (!id || seenIds.has(id)) continue;
        const isPinned = Boolean(
          row.getAttribute?.("data-pinned") === "true" ||
            isInsidePinnedSidebarSection(row) ||
            knownPinnedTabs.has(id)
        );
        if (!isPinned) continue;
        seenIds.add(id);
        pinnedEntries.push({ id, row });
      }
      if (pinnedEntries.length < 2) return;

      const rankMap = new Map();
      let rank = 0;
      for (const id of list) {
        if (!rankMap.has(id)) {
          rankMap.set(id, rank);
          rank += 1;
        }
      }
      for (const entry of pinnedEntries) {
        if (!rankMap.has(entry.id)) {
          rankMap.set(entry.id, rank);
          rank += 1;
        }
      }

      // Group rows by their shared parent container (walking up at most 1 level for <li> wrappers).
      const directParents = new Map();
      for (const entry of pinnedEntries) {
        const p = entry.row.parentElement;
        if (!p) continue;
        directParents.set(p, (directParents.get(p) || 0) + 1);
      }
      let container = null;
      let bestCount = 0;
      for (const [p, count] of directParents.entries()) {
        if (count > bestCount) {
          container = p;
          bestCount = count;
        }
      }
      const resolved = pinnedEntries.map((entry) => {
        let item = entry.row;
        const p = item.parentElement;
        if (container && p && p !== container && p.parentElement === container && p.children?.length === 1) {
          item = p;
        }
        return { id: entry.id, item, parent: item.parentElement };
      });
      if (!container) {
        for (const r of resolved) {
          if (r.parent) {
            container = r.parent;
            break;
          }
        }
      }
      if (!container) return;

      const matching = resolved.filter((r) => r.parent === container);
      if (matching.length < 2) return;
      const matchedItemSet = new Set(matching.map((m) => m.item));
      if (!isSafeReorderContainer(container, matchedItemSet)) return;

      // Use CSS flex order so React's DOM child list is never mutated.
      if (container.dataset) {
        if (container.dataset.agyPinnedOrder !== "1") {
          container.dataset.agyPinnedOrder = "1";
        }
      } else if (typeof container.setAttribute === "function") {
        if (container.getAttribute?.("data-agy-pinned-order") !== "1") {
          container.setAttribute("data-agy-pinned-order", "1");
        }
      }
      for (const { id, item } of matching) {
        const orderVal = rankMap.get(id);
        if (item.style && orderVal !== undefined) {
          const nextOrder = String(orderVal);
          if (item.style.order !== nextOrder) {
            item.style.order = nextOrder;
          }
        }
      }
      lastSyncedPinnedOrderSig = inputOrderSig;
      lastSyncedPinnedOrderDomVer = sidebarDomVersion;
      lastSyncedPinnedContainer = container;
    }

    function clearSidebarDropIndicators() {
      if (lastSidebarDropEl) {
        if (lastSidebarDropEl.dataset) delete lastSidebarDropEl.dataset.agySidebarDrop;
        lastSidebarDropEl.removeAttribute?.("data-agy-sidebar-drop");
        lastSidebarDropEl = null;
        lastSidebarDropPos = "";
      }
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
      try {
        for (const el of document.querySelectorAll("[data-agy-sidebar-drop]")) {
          if (el.dataset) delete el.dataset.agySidebarDrop;
          el.removeAttribute?.("data-agy-sidebar-drop");
        }
      } catch (_err) {}
    }

    function applySidebarOrderToRows(orderedIds) {
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
      const list = Array.isArray(orderedIds) ? uniqueStringList(orderedIds) : [];
      if (list.length < 2) return;
      const rowSelector =
        '[data-testid="conversation-row-sidebar"], [data-testid="conversation-list-row"]';
      const sidebarRoots = getNativeSidebarElements();
      let rows = [];
      try {
        if (sidebarRoots.length > 0) {
          const seenEl = new Set();
          for (const sr of sidebarRoots) {
            if (!sr || typeof sr.querySelectorAll !== "function") continue;
            for (const el of sr.querySelectorAll(rowSelector)) {
              if (!el || seenEl.has(el)) continue;
              seenEl.add(el);
              rows.push(el);
            }
          }
        } else {
          rows = Array.from(document.querySelectorAll(rowSelector));
        }
      } catch (_err) {
        return;
      }
      const rankMap = new Map();
      list.forEach((id, i) => rankMap.set(id, i));
      const byParent = new Map();
      for (const row of rows) {
        if (!row || (rootEl && rootEl.contains?.(row))) continue;
        const id =
          normalizeId(row.getAttribute?.("data-cascade-id")) ||
          normalizeId(row.getAttribute?.("data-conv-id")) ||
          normalizeId(row.getAttribute?.("data-conversation-id"));
        if (!id || !rankMap.has(id)) continue;
        const p = row.parentElement;
        if (!p) continue;
        if (!byParent.has(p)) byParent.set(p, []);
        byParent.get(p).push({ id, row });
      }
      for (const [parent, entries] of byParent.entries()) {
        if (entries.length < 2) continue;
        if (
          parent === document.body ||
          parent === document.documentElement ||
          parent.getAttribute?.("role") === "navigation" ||
          parent.getAttribute?.("role") === "dialog" ||
          parent.dataset?.agyNativeShell === "1" ||
          parent.dataset?.agyNativeSidebarWrap === "1"
        ) {
          continue;
        }
        const matchedRowSet = new Set(entries.map((e) => e.row));
        if (parent.children && parent.children.length > 0) {
          let hasNonRowChild = false;
          for (let i = 0; i < parent.children.length; i += 1) {
            const child = parent.children[i];
            if (child && !matchedRowSet.has(child)) {
              hasNonRowChild = true;
              break;
            }
          }
          if (hasNonRowChild) continue;
        }
        if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
          try {
            const flexDir = String(window.getComputedStyle(parent)?.flexDirection || "");
            if (flexDir.startsWith("row")) continue;
          } catch (_err) {}
        }
        if (parent.dataset) parent.dataset.agyPinnedOrder = "1";
        else parent.setAttribute?.("data-agy-pinned-order", "1");
        for (const { id, row } of entries) {
          if (row.style) row.style.order = String(rankMap.get(id));
        }
      }
    }

    function bindNativeSidebarDragReorder() {
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
      let rows = [];
      try {
        rows = Array.from(
          document.querySelectorAll(
            '[data-testid="conversation-row-sidebar"], [data-testid="conversation-list-row"]'
          )
        );
      } catch (_err) {
        return;
      }
      for (const row of rows) {
        if (!row || (rootEl && rootEl.contains?.(row))) continue;
        // Shipped Antigravity uses a pointer-based sortable on [data-sidebar-row-id] inside
        // [data-sidebar-section-id]. Setting draggable="true" starts an HTML5 drag that
        // suppresses pointermove and breaks native sorting, so never attach HTML5 drag there.
        if (
          row.getAttribute?.("data-sidebar-row-id") != null ||
          row.closest?.("[data-sidebar-row-id], [data-sidebar-section-id]")
        ) {
          continue;
        }
        if (row.dataset?.agySidebarDragBound === "1") continue;
        let id =
          normalizeId(row.getAttribute?.("data-cascade-id")) ||
          normalizeId(row.getAttribute?.("data-conv-id")) ||
          normalizeId(row.getAttribute?.("data-conversation-id"));
        if (!id) {
          const link = row.querySelector?.('a[href*="/c/"]');
          if (link) {
            const parsed = parseConvIdsFromPathname(link.getAttribute?.("href") || "");
            if (parsed.length > 0) id = parsed[0];
          }
        }
        if (!id) continue;
        if (row.dataset) row.dataset.agySidebarDragBound = "1";
        row.setAttribute?.("draggable", "true");
        if (!sidebarDragAbortController && typeof AbortController === "function") {
          sidebarDragAbortController = new AbortController();
        }
        const dragListenOpts = sidebarDragAbortController ? { signal: sidebarDragAbortController.signal } : undefined;

        row.addEventListener("dragstart", (ev) => {
          dragState = { convId: id, fromSidebar: true };
          row.classList?.add?.("agy-sidebar-row--dragging");
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            try {
              ev.dataTransfer.setData("application/x-agy-conv-id", id);
              ev.dataTransfer.setData("text/plain", id);
            } catch (_err) {}
          }
          publishDragState(id);
        }, dragListenOpts);

        row.addEventListener("dragover", (ev) => {
          const draggedId = readDraggedConvId(ev);
          if (!draggedId || draggedId === id) return;
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
          const rect = row.getBoundingClientRect?.();
          const placement = rect && ev.clientY >= rect.top + rect.height / 2 ? "after" : "before";
          if (lastSidebarDropEl === row && lastSidebarDropPos === placement) return;
          clearSidebarDropIndicators();
          lastSidebarDropEl = row;
          lastSidebarDropPos = placement;
          if (row.dataset) row.dataset.agySidebarDrop = placement;
          else row.setAttribute?.("data-agy-sidebar-drop", placement);
        }, dragListenOpts);

        row.addEventListener("dragleave", () => {
          if (lastSidebarDropEl === row) {
            lastSidebarDropEl = null;
            lastSidebarDropPos = "";
          }
          if (row.dataset) delete row.dataset.agySidebarDrop;
          row.removeAttribute?.("data-agy-sidebar-drop");
        }, dragListenOpts);

        row.addEventListener("drop", (ev) => {
          const draggedId = readDraggedConvId(ev);
          if (!draggedId || draggedId === id) return;
          ev.preventDefault();
          ev.stopPropagation();
          const rect = row.getBoundingClientRect?.();
          const placement = rect && ev.clientY >= rect.top + rect.height / 2 ? "after" : "before";
          clearSidebarDropIndicators();
          removeSplitDropOverlay();
          const parent = row.parentElement;
          const siblingIds = [];
          if (parent && parent.children) {
            for (const sib of Array.from(parent.children)) {
              const sid =
                normalizeId(sib.getAttribute?.("data-cascade-id")) ||
                normalizeId(sib.getAttribute?.("data-conv-id")) ||
                normalizeId(sib.getAttribute?.("data-conversation-id"));
              if (sid && !siblingIds.includes(sid)) siblingIds.push(sid);
            }
          }
          const isPinnedGroup =
            row.getAttribute?.("data-pinned") === "true" ||
            isInsidePinnedSidebarSection(row) ||
            knownPinnedTabs.has(id) ||
            knownPinnedTabs.has(draggedId);
          dragState = null;
          clearCrossWindowDragState();
          if (isPinnedGroup) {
            const next = sanitizeTabStripState(state);
            const baseOrder = uniqueStringList([...(next.tabOrder || []), ...siblingIds]);
            if (!baseOrder.includes(draggedId)) baseOrder.push(draggedId);
            next.tabOrder = reorderTabs(baseOrder, draggedId, id, placement);
            commitState(next);
            syncNativeSidebarPinnedOrder(next.tabOrder);
          } else {
            const currentOrder = uniqueStringList([...loadSidebarOrder(), ...siblingIds]);
            if (!currentOrder.includes(draggedId)) currentOrder.push(draggedId);
            const nextOrder = reorderTabs(currentOrder, draggedId, id, placement);
            saveSidebarOrder(nextOrder);
            applySidebarOrderToRows(nextOrder);
          }
        }, dragListenOpts);

        row.addEventListener("dragend", () => {
          row.classList?.remove?.("agy-sidebar-row--dragging");
          clearSidebarDropIndicators();
          removeSplitDropOverlay();
          dragState = null;
          clearCrossWindowDragState();
        }, dragListenOpts);
      }
      const savedUnpinned = loadSidebarOrder();
      if (savedUnpinned.length >= 2) {
        applySidebarOrderToRows(savedUnpinned);
      }
    }

    function getOpenSplitIds() {
      const fromPath = parseConvIdsFromPathname(window.location?.pathname || "");
      if (fromPath.length > 0) return fromPath;
      return parseConvIdsFromPathname(window.location?.hash || "");
    }

    function navigateFallback(targetPath) {
      if (!targetPath) return;
      try {
        window.history?.pushState?.(null, "", targetPath);
        emitRouteChange({ pathname: targetPath, source: "tabStrip:navigateFallback" });
      } catch (_err) {
        // Ignore navigation errors in synthetic DOMs.
      }
    }

    function handleRemoveFromSplitView(tab) {
      if (!tab || !tab.id) return;
      if (typeof callbacks.onCloseSplitPane === "function") {
        callbacks.onCloseSplitPane(tab.id, tab);
        return;
      }
      const remaining = getOpenSplitIds().filter((id) => id !== tab.id);
      if (remaining.length > 1) {
        navigateFallback(
          `/c/${remaining.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(remaining[0])}`
        );
      } else if (remaining.length === 1) {
        navigateFallback(`/c/${encodeURIComponent(remaining[0])}`);
      } else {
        navigateFallback("/");
      }
    }

    function handleCloseTab(tab) {
      if (typeof callbacks.onCloseTab === "function") {
        callbacks.onCloseTab(tab.id, tab);
        unpinConversation(tab.id);
        return;
      }
      if (dataOverride && Array.isArray(dataOverride.tabs)) {
        dataOverride = {
          ...dataOverride,
          tabs: dataOverride.tabs.filter((t) => normalizeId(t.id) !== tab.id),
        };
      }
      const next = sanitizeTabStripState(state);
      next.pinnedIds = next.pinnedIds.filter((id) => id !== tab.id);
      next.tabOrder = next.tabOrder.filter((id) => id !== tab.id);
      stableSeenOrder = stableSeenOrder.filter((id) => id !== tab.id);
      delete next.tabGroupMap[tab.id];
      commitState(next);
      unpinConversation(tab.id);
    }

    function bindTabDragHandlers(tabEl, tabRef) {
      let ptrState = null;

      tabEl.addEventListener("dragstart", (ev) => ev.preventDefault());

      const measureSiblingLayoutRects = (sibEls, parent, vertical) => {
        const parentRect = parent?.getBoundingClientRect ? parent.getBoundingClientRect() : null;
        const parentStart = parentRect ? (vertical ? parentRect.top : parentRect.left) : 0;
        const parentScroll = vertical ? Number(parent?.scrollTop) || 0 : Number(parent?.scrollLeft) || 0;
        return sibEls.map((el) => {
          const offsetSize = vertical ? Number(el.offsetHeight) || 0 : Number(el.offsetWidth) || 0;
          if (parentRect && offsetSize > 0 && el.offsetParent === parent) {
            const offsetPos = vertical ? Number(el.offsetTop) || 0 : Number(el.offsetLeft) || 0;
            const start = parentStart + offsetPos - parentScroll;
            return { start, size: offsetSize, center: start + offsetSize * 0.5 };
          }
          const r = el.getBoundingClientRect();
          const start = vertical ? r.top : r.left;
          const size = vertical ? r.height : r.width;
          return { start, size, center: start + size * 0.5 };
        });
      };

      const ensureDropIndicator = (st) => {
        if (!st || !st.parent) return null;
        if (st.indicatorEl && st.indicatorEl.parentNode === st.parent) return st.indicatorEl;
        const ind = document.createElement("div");
        ind.className = "agy-tab-drop-indicator";
        ind.dataset.visible = "0";
        st.parent.appendChild(ind);
        st.indicatorEl = ind;
        return ind;
      };

      const hideDropIndicator = (st) => {
        if (!st || !st.indicatorEl) return;
        st.indicatorEl.dataset.visible = "0";
      };

      const removeDropIndicator = (st) => {
        if (!st || !st.indicatorEl) return;
        if (st.indicatorEl.parentNode) {
          st.indicatorEl.parentNode.removeChild(st.indicatorEl);
        }
        st.indicatorEl = null;
      };

      const getDragScrollContainer = (st) => {
        if (!st || !st.parent) return currentTabsTrackEl || null;
        if (
          currentTabsTrackEl &&
          currentTabsTrackEl !== st.parent &&
          typeof currentTabsTrackEl.contains === "function" &&
          currentTabsTrackEl.contains(st.parent)
        ) {
          return currentTabsTrackEl;
        }
        return st.parent;
      };

      const refreshDragLayoutCache = (st) => {
        if (!st || !st.parent) return null;
        const scrollEl = getDragScrollContainer(st);
        const parentRect = st.parent.getBoundingClientRect ? st.parent.getBoundingClientRect() : null;
        const scrollRect =
          scrollEl === st.parent
            ? parentRect
            : scrollEl?.getBoundingClientRect
              ? scrollEl.getBoundingClientRect()
              : parentRect;
        const parentStart = parentRect ? (st.vertical ? parentRect.top : parentRect.left) : 0;
        const scrollPos = scrollEl
          ? st.vertical
            ? Number(scrollEl.scrollTop) || 0
            : Number(scrollEl.scrollLeft) || 0
          : 0;
        const maxScroll = scrollEl
          ? st.vertical
            ? Math.max(0, (Number(scrollEl.scrollHeight) || 0) - (Number(scrollEl.clientHeight) || 0))
            : Math.max(0, (Number(scrollEl.scrollWidth) || 0) - (Number(scrollEl.clientWidth) || 0))
          : 0;
        const rects = measureSiblingLayoutRects(st.currentSibEls, st.parent, st.vertical);
        st.scrollEl = scrollEl;
        st.cachedParentRect = parentRect;
        st.cachedScrollRect = scrollRect;
        st.cachedParentStart = parentStart;
        st.cachedScrollPos = scrollPos;
        st.cachedMaxScroll = maxScroll;
        st.cachedLayoutRects = rects;
        st.cachedLayoutVersion = dragLayoutVersion;
        st.stripRect = rootEl?.getBoundingClientRect ? rootEl.getBoundingClientRect() : scrollRect || parentRect;
        st.lastIndicatorOffset = null;
        return rects;
      };

      const updateDropIndicator = (st, layoutRects, targetIndex, pointerPos) => {
        const ind = ensureDropIndicator(st);
        if (!ind || !st.parent) return;
        const parentStart = Number.isFinite(st.cachedParentStart) ? st.cachedParentStart : 0;
        const scrollEl = st.scrollEl || st.parent;
        const parentScroll =
          st.parent === scrollEl
            ? Number.isFinite(st.cachedScrollPos)
              ? st.cachedScrollPos
              : 0
            : st.vertical
              ? Number(st.parent.scrollTop) || 0
              : Number(st.parent.scrollLeft) || 0;
        const offset = computeDropIndicatorOffset(layoutRects, targetIndex, pointerPos, parentStart, parentScroll);
        if (offset !== st.lastIndicatorOffset) {
          st.lastIndicatorOffset = offset;
          ind.style.transform = st.vertical ? `translate3d(0, ${offset}px, 0)` : `translate3d(${offset}px, 0, 0)`;
        }
        if (ind.dataset.visible !== "1") {
          ind.dataset.visible = "1";
        }
      };

      const restoreDomOrder = (st) => {
        if (!st || !st.parent || !Array.isArray(st.originalEls) || st.originalEls.length === 0) return;
        if (typeof st.parent.insertBefore !== "function") return;
        const anchor = st.indicatorEl && st.indicatorEl.parentNode === st.parent ? st.indicatorEl : null;
        for (const el of st.originalEls) {
          if (el.parentNode === st.parent) {
            st.parent.insertBefore(el, anchor);
          }
        }
        st.currentSibEls = st.originalEls.slice();
        st.curIndex = st.initialIndex;
        st.targetIndex = st.initialIndex;
        st.cachedLayoutRects = Array.isArray(st.originalLayoutRects)
          ? st.originalLayoutRects.map((r) => ({ ...r }))
          : null;
        st.lastIndicatorOffset = null;
      };

      const moveTabDomToIndex = (st, targetIndex) => {
        if (!st || !st.parent) return false;
        const fromIdx = st.curIndex;
        if (targetIndex === fromIdx || targetIndex < 0 || targetIndex >= st.currentSibEls.length) return false;
        const beforeRects =
          Array.isArray(st.cachedLayoutRects) && st.cachedLayoutRects.length === st.currentSibEls.length
            ? st.cachedLayoutRects
            : measureSiblingLayoutRects(st.currentSibEls, st.parent, st.vertical);
        const beforeStartByEl = new Map();
        for (let i = 0; i < st.currentSibEls.length; i += 1) {
          beforeStartByEl.set(st.currentSibEls[i], beforeRects[i].start);
        }

        const others = st.currentSibEls.filter((el) => el !== st.el);
        if (typeof st.parent.insertBefore === "function") {
          if (targetIndex < others.length) {
            st.parent.insertBefore(st.el, others[targetIndex]);
          } else if (others.length > 0) {
            const lastOther = others[others.length - 1];
            const refNode = lastOther.nextSibling || null;
            if (refNode !== st.el) {
              st.parent.insertBefore(st.el, refNode);
            }
          }
        }

        const nextOrder = others.slice();
        nextOrder.splice(targetIndex, 0, st.el);
        st.currentSibEls = nextOrder;
        st.curIndex = targetIndex;
        st.targetIndex = targetIndex;

        const afterRects = measureSiblingLayoutRects(st.currentSibEls, st.parent, st.vertical);
        st.cachedLayoutRects = afterRects;
        st.lastIndicatorOffset = null;
        const animated = [];
        for (let i = 0; i < st.currentSibEls.length; i += 1) {
          const sibEl = st.currentSibEls[i];
          if (sibEl === st.el) continue;
          const prevStart = beforeStartByEl.get(sibEl);
          const nextStart = afterRects[i].start;
          const delta = Number.isFinite(prevStart) ? prevStart - nextStart : 0;
          if (Math.abs(delta) > 0.5) {
            sibEl.style.transition = "none";
            sibEl.style.transform = st.vertical
              ? `translate3d(0, ${delta}px, 0)`
              : `translate3d(${delta}px, 0, 0)`;
            animated.push(sibEl);
          }
        }
        if (animated.length > 0) {
          void st.parent.offsetWidth;
          const playFlip = () => {
            for (const sibEl of animated) {
              if (!ptrState || ptrState !== st) continue;
              sibEl.style.transition = "transform 150ms cubic-bezier(0.22, 1, 0.36, 1)";
              sibEl.style.transform = "";
            }
          };
          if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
            window.requestAnimationFrame(playFlip);
          } else {
            playFlip();
          }
        }
        return afterRects;
      };

      const stopAutoScroll = (st) => {
        if (!st) return;
        if (st.autoScrollRaf !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(st.autoScrollRaf);
        }
        st.autoScrollRaf = null;
        st.autoScrollDir = 0;
        st.autoScrollSpeed = 0;
      };

      const clearPtrTransforms = (st) => {
        if (!st) return;
        stopAutoScroll(st);
        removeDropIndicator(st);
        rootEl?.classList?.remove("agy-tabstrip--dragging");
        st.el.classList.remove("agy-tab--dragging");
        st.el.style.transform = "";
        st.el.style.transition = "";
        if (st.lockedSize) {
          st.el.style.width = st.savedWidth || "";
          st.el.style.minWidth = st.savedMinWidth || "";
          st.el.style.flexShrink = st.savedFlexShrink || "";
          st.lockedSize = false;
        }
        for (const el of st.originalEls || []) {
          el.style.transform = "";
          el.style.transition = "";
        }
      };

      const finishPtrDrag = (commit) => {
        const st = ptrState;
        if (!st) return;
        ptrState = null;
        if (activePtrDragAbort === st.abortFn) activePtrDragAbort = null;
        if (activePtrDragWheel === st.onWheel) activePtrDragWheel = null;
        if (activePtrDragSyncScroll === st.syncScroll) activePtrDragSyncScroll = null;
        if (st.onPointerMove) window.removeEventListener("pointermove", st.onPointerMove, true);
        if (st.onPointerUp) window.removeEventListener("pointerup", st.onPointerUp, true);
        if (st.onPointerCancel) window.removeEventListener("pointercancel", st.onPointerCancel, true);
        if (st.onCancelPointerDown) window.removeEventListener("pointerdown", st.onCancelPointerDown, true);
        if (st.onContextMenuCancel) window.removeEventListener("contextmenu", st.onContextMenuCancel, true);
        if (st.onWheel) window.removeEventListener("wheel", st.onWheel, true);
        if (st.onKeyDown) document.removeEventListener("keydown", st.onKeyDown, true);
        if (st.onLostPointerCapture) st.el?.removeEventListener?.("lostpointercapture", st.onLostPointerCapture);
        rootEl?.classList?.remove("agy-tabstrip--dragging");
        if (st.pointerCaptured && typeof st.el?.releasePointerCapture === "function") {
          try { st.el.releasePointerCapture(st.pointerId); } catch {}
          st.pointerCaptured = false;
        }
        removeSplitDropOverlay();
        clearCrossWindowDragState();
        const wasActive = st.active;
        if (wasActive) tabDragActive = false;
        const splitZone = st.splitZone || "";
        const crossMonitorTarget = st.crossMonitorTarget || null;
        const originalIds = (st.originalIds || []).slice();
        const reordered = (st.currentSibEls || []).map((el) => el.dataset?.convId || "").filter(Boolean);
        if (!commit && wasActive) {
          restoreDomOrder(st);
        }
        clearPtrTransforms(st);
        if (!wasActive) return;
        suppressNextClickUntil = Date.now() + 140;
        if (commit && crossMonitorTarget) {
          if (typeof callbacks.onMoveToMonitor === "function") {
            callbacks.onMoveToMonitor(st.id, crossMonitorTarget.monitorNum);
          } else if (typeof callbacks.moveToMonitor === "function") {
            callbacks.moveToMonitor(st.id, crossMonitorTarget.targetSide);
          }
          scheduleImmediateRender();
          return;
        }
        if (commit && splitZone && typeof callbacks.onDropSplitPane === "function") {
          callbacks.onDropSplitPane(st.id, splitZone);
          return;
        }
        const orderChanged =
          commit &&
          reordered.length === originalIds.length &&
          reordered.some((id, idx) => id !== originalIds[idx]);
        if (!orderChanged) {
          scheduleImmediateRender();
          return;
        }

        const next = sanitizeTabStripState(state);
        if (st.pinned) {
          next.pinnedIds = reordered;
          const pinnedSet = new Set(reordered);
          const rest = (Array.isArray(next.tabOrder) ? next.tabOrder : []).filter((id) => !pinnedSet.has(id));
          next.tabOrder = [...reordered, ...rest];
        } else {
          const allNonPinned = getCurrentNonPinnedTabIds();
          const subsetSet = new Set(reordered);
          if (allNonPinned.length === 0 || !reordered.every((id) => allNonPinned.includes(id))) {
            const rest = (Array.isArray(next.tabOrder) ? next.tabOrder : []).filter((id) => !subsetSet.has(id));
            next.tabOrder = [...reordered, ...rest];
          } else {
            let cursor = 0;
            next.tabOrder = allNonPinned.map((id) => (subsetSet.has(id) ? reordered[cursor++] : id));
          }
        }
        commitState(next);
        syncNativeSidebarPinnedOrder(next.tabOrder);
      };

      const applyDragScrollShift = (st, actualDelta, nextScroll) => {
        if (!st || !actualDelta) return;
        st.cachedScrollPos = nextScroll;
        const scrollEl = st.scrollEl || st.parent;
        if (scrollEl && st.parent && scrollEl !== st.parent && Number.isFinite(st.cachedParentStart)) {
          st.cachedParentStart -= actualDelta;
        }
        if (Array.isArray(st.cachedLayoutRects)) {
          for (let i = 0; i < st.cachedLayoutRects.length; i += 1) {
            const r = st.cachedLayoutRects[i];
            if (r) {
              r.start -= actualDelta;
              r.center -= actualDelta;
            }
          }
        }
        st.lastIndicatorOffset = null;
        updateScrollIndicators();
        if (st.lastPointerEvent && !st.splitZone && !st.crossMonitorTarget) {
          applyInStripDragPosition(st, st.lastPointerEvent);
        }
      };

      const applyDragScrollDelta = (st, delta) => {
        if (!st || !st.active || !Number.isFinite(delta) || delta === 0) return 0;
        const scrollEl = st.scrollEl || getDragScrollContainer(st);
        if (!scrollEl) return 0;
        st.scrollEl = scrollEl;
        const vertical = Boolean(st.vertical);
        const maxScroll = vertical
          ? Math.max(0, (Number(scrollEl.scrollHeight) || 0) - (Number(scrollEl.clientHeight) || 0))
          : Math.max(0, (Number(scrollEl.scrollWidth) || 0) - (Number(scrollEl.clientWidth) || 0));
        st.cachedMaxScroll = maxScroll;
        if (maxScroll <= 0) return 0;
        const prevScroll = vertical ? Number(scrollEl.scrollTop) || 0 : Number(scrollEl.scrollLeft) || 0;
        const nextScroll = Math.max(0, Math.min(maxScroll, prevScroll + delta));
        const actualDelta = nextScroll - prevScroll;
        if (actualDelta === 0) return 0;
        if (vertical) {
          scrollEl.scrollTop = nextScroll;
          savedScrollTop = nextScroll;
        } else {
          scrollEl.scrollLeft = nextScroll;
          savedScrollLeft = nextScroll;
        }
        applyDragScrollShift(st, actualDelta, nextScroll);
        return actualDelta;
      };

      const syncExternalDragScroll = (st) => {
        if (!st || !st.active) return;
        const scrollEl = st.scrollEl || getDragScrollContainer(st);
        if (!scrollEl) return;
        const vertical = Boolean(st.vertical);
        const nextScroll = vertical ? Number(scrollEl.scrollTop) || 0 : Number(scrollEl.scrollLeft) || 0;
        const prevScroll = Number.isFinite(st.cachedScrollPos) ? st.cachedScrollPos : nextScroll;
        const actualDelta = nextScroll - prevScroll;
        if (actualDelta === 0) return;
        applyDragScrollShift(st, actualDelta, nextScroll);
      };

      const updateAutoScroll = (st, clientPos) => {
        if (!st || !st.parent) return;
        const scrollEl = st.scrollEl || getDragScrollContainer(st);
        if (!scrollEl) {
          stopAutoScroll(st);
          return;
        }
        st.scrollEl = scrollEl;
        const vertical = Boolean(st.vertical);
        const maxScroll = vertical
          ? Math.max(0, (Number(scrollEl.scrollHeight) || 0) - (Number(scrollEl.clientHeight) || 0))
          : Math.max(0, (Number(scrollEl.scrollWidth) || 0) - (Number(scrollEl.clientWidth) || 0));
        st.cachedMaxScroll = maxScroll;
        if (maxScroll <= 0) {
          stopAutoScroll(st);
          return;
        }
        const scrollRect =
          st.cachedScrollRect ||
          st.cachedParentRect ||
          (scrollEl.getBoundingClientRect ? scrollEl.getBoundingClientRect() : null);
        if (!scrollRect) {
          stopAutoScroll(st);
          return;
        }
        const rectStart = vertical ? scrollRect.top : scrollRect.left;
        const rectEnd = vertical ? scrollRect.bottom : scrollRect.right;
        const curScroll = Number.isFinite(st.cachedScrollPos)
          ? st.cachedScrollPos
          : vertical
            ? Number(scrollEl.scrollTop) || 0
            : Number(scrollEl.scrollLeft) || 0;
        const speed = computeDragAutoScrollSpeed(clientPos, rectStart, rectEnd, curScroll, maxScroll);
        st.autoScrollSpeed = speed;
        st.autoScrollDir = speed < 0 ? -1 : speed > 0 ? 1 : 0;
        if (speed === 0) {
          stopAutoScroll(st);
          return;
        }
        if (st.autoScrollRaf === null && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          const step = () => {
            if (!ptrState || ptrState !== st || st.autoScrollSpeed === 0) {
              st.autoScrollRaf = null;
              return;
            }
            const moved = applyDragScrollDelta(st, st.autoScrollSpeed);
            if (moved === 0) {
              stopAutoScroll(st);
              return;
            }
            const latestScroll = Number.isFinite(st.cachedScrollPos) ? st.cachedScrollPos : 0;
            if (
              (st.autoScrollSpeed < 0 && latestScroll <= 0) ||
              (st.autoScrollSpeed > 0 && latestScroll >= st.cachedMaxScroll)
            ) {
              stopAutoScroll(st);
              return;
            }
            st.autoScrollRaf = window.requestAnimationFrame(step);
          };
          st.autoScrollRaf = window.requestAnimationFrame(step);
        }
      };

      const onDragWheel = (ev) => {
        const st = ptrState;
        if (!st || !st.active || st.splitZone || st.crossMonitorTarget) return;
        if (ev.__agyDragWheelHandled) return;
        const scrollEl = st.scrollEl || getDragScrollContainer(st);
        if (!scrollEl) return;
        const vertical = Boolean(st.vertical);
        const maxScroll = vertical
          ? Math.max(0, (Number(scrollEl.scrollHeight) || 0) - (Number(scrollEl.clientHeight) || 0))
          : Math.max(0, (Number(scrollEl.scrollWidth) || 0) - (Number(scrollEl.clientWidth) || 0));
        if (maxScroll <= 0) return;
        let dx = Number(ev.deltaX) || 0;
        let dy = Number(ev.deltaY) || 0;
        if (ev.deltaMode === 1) {
          dx *= 16;
          dy *= 16;
        } else if (ev.deltaMode === 2) {
          const page = vertical ? Number(scrollEl.clientHeight) || 300 : Number(scrollEl.clientWidth) || 300;
          dx *= page;
          dy *= page;
        }
        const delta = vertical ? dy : Math.abs(dy) >= Math.abs(dx) ? dy : dx;
        if (!delta) return;
        ev.__agyDragWheelHandled = true;
        ev.preventDefault?.();
        ev.stopPropagation?.();
        applyDragScrollDelta(st, delta);
        if (st.lastPointerEvent) {
          updateAutoScroll(st, vertical ? st.lastPointerEvent.clientY : st.lastPointerEvent.clientX);
        }
      };

      const applyInStripDragPosition = (st, ev) => {
        const pointerPos = st.vertical ? ev.clientY : ev.clientX;
        let layoutRects =
          Array.isArray(st.cachedLayoutRects) && st.cachedLayoutVersion === dragLayoutVersion
            ? st.cachedLayoutRects
            : refreshDragLayoutCache(st);
        const targetIndex = computeTabInsertionIndex(pointerPos, layoutRects, st.curIndex, {
          minIndex: st.minIndex,
          maxIndex: st.maxIndex,
        });
        if (targetIndex !== st.curIndex) {
          const updatedRects = moveTabDomToIndex(st, targetIndex);
          if (Array.isArray(updatedRects)) {
            layoutRects = updatedRects;
          }
        }
        const draggedSlot = layoutRects[st.curIndex];
        const draggedStart = draggedSlot ? draggedSlot.start : 0;
        const desiredStart = pointerPos - st.grabOffset;
        const axisDelta = desiredStart - draggedStart;
        const rawOrtho = st.vertical ? ev.clientX - st.startX : ev.clientY - st.startY;
        const orthoDrift = Math.max(-4, Math.min(4, rawOrtho * 0.2));
        const nextTransform = st.vertical
          ? `translate3d(${orthoDrift}px, ${axisDelta}px, 0)`
          : `translate3d(${axisDelta}px, ${orthoDrift}px, 0)`;
        if (tabEl.style.transition !== "none") {
          tabEl.style.transition = "none";
        }
        if (st.lastDraggedTransform !== nextTransform) {
          st.lastDraggedTransform = nextTransform;
          tabEl.style.transform = nextTransform;
        }
        updateDropIndicator(st, layoutRects, st.curIndex, pointerPos);
      };

      const onPointerMove = (ev) => {
        if (!ptrState || ev.pointerId !== ptrState.pointerId) return;
        if (ptrState.active && typeof ev.buttons === "number" && ev.buttons === 0) {
          finishPtrDrag(true);
          return;
        }
        if (!ptrState.active) {
          if (Math.hypot(ev.clientX - ptrState.startX, ev.clientY - ptrState.startY) < 4) return;
          const sibEls = Array.from(ptrState.parent.children).filter(
            (el) => el.classList?.contains?.("agy-tab") && (el.dataset?.pinned === "1") === ptrState.pinned
          );
          const curIndex = sibEls.indexOf(tabEl);
          const canSplitPull = typeof callbacks.onDropSplitPane === "function";
          if (curIndex < 0 || (sibEls.length < 2 && !canSplitPull)) {
            finishPtrDrag(false);
            return;
          }
          const rects = sibEls.map((el) => el.getBoundingClientRect());
          let vertical = false;
          if (rects.length >= 2) {
            vertical = Math.abs(rects[1].top - rects[0].top) > Math.abs(rects[1].left - rects[0].left);
          }
          ptrState.vertical = vertical;
          const draggedRect = rects[curIndex];
          const draggedStart = vertical ? draggedRect.top : draggedRect.left;
          const draggedSize = vertical ? draggedRect.height : draggedRect.width;
          const firstTabIsLilXan =
            sibEls.length > 0 &&
            isLilXanTab({
              id: sibEls[0].dataset?.convId || "",
              title: sibEls[0].querySelector?.(".agy-tab-title")?.textContent || "",
            });
          const selfIsLilXan = isLilXanTab({
            id: tabEl.dataset?.convId || "",
            title: tabEl.querySelector?.(".agy-tab-title")?.textContent || "",
          });

          ptrState.originalEls = sibEls.slice();
          ptrState.originalIds = sibEls.map((el) => el.dataset?.convId || "");
          ptrState.currentSibEls = sibEls.slice();
          ptrState.initialIndex = curIndex;
          ptrState.curIndex = curIndex;
          ptrState.targetIndex = curIndex;
          ptrState.minIndex = selfIsLilXan ? 0 : firstTabIsLilXan ? 1 : 0;
          ptrState.maxIndex = selfIsLilXan ? 0 : sibEls.length - 1;
          ptrState.grabOffset = (vertical ? ptrState.startY : ptrState.startX) - draggedStart;
          const scrollEl = getDragScrollContainer(ptrState);
          const parentRect = ptrState.parent.getBoundingClientRect ? ptrState.parent.getBoundingClientRect() : null;
          const scrollRect =
            scrollEl === ptrState.parent
              ? parentRect
              : scrollEl?.getBoundingClientRect
                ? scrollEl.getBoundingClientRect()
                : parentRect;
          ptrState.scrollEl = scrollEl;
          ptrState.cachedParentRect = parentRect;
          ptrState.cachedScrollRect = scrollRect;
          ptrState.cachedParentStart = parentRect ? (vertical ? parentRect.top : parentRect.left) : 0;
          ptrState.cachedScrollPos = scrollEl
            ? vertical
              ? Number(scrollEl.scrollTop) || 0
              : Number(scrollEl.scrollLeft) || 0
            : 0;
          ptrState.cachedMaxScroll = scrollEl
            ? vertical
              ? Math.max(0, (Number(scrollEl.scrollHeight) || 0) - (Number(scrollEl.clientHeight) || 0))
              : Math.max(0, (Number(scrollEl.scrollWidth) || 0) - (Number(scrollEl.clientWidth) || 0))
            : 0;
          const initialLayoutRects = rects.map((r) => {
            const start = vertical ? r.top : r.left;
            const size = vertical ? r.height : r.width;
            return { start, size, center: start + size * 0.5 };
          });
          ptrState.cachedLayoutRects = initialLayoutRects;
          ptrState.originalLayoutRects = initialLayoutRects.map((r) => ({ ...r }));
          ptrState.cachedLayoutVersion = dragLayoutVersion;
          ptrState.lastIndicatorOffset = null;
          ptrState.lastDraggedTransform = "";
          ptrState.stripRect = rootEl ? rootEl.getBoundingClientRect() : parentRect;
          ptrState.splitZone = "";
          ptrState.crossMonitorTarget = null;
          ptrState.active = true;
          tabDragActive = true;

          if (!vertical && Number.isFinite(draggedSize) && draggedSize > 0) {
            ptrState.savedWidth = tabEl.style.width || "";
            ptrState.savedMinWidth = tabEl.style.minWidth || "";
            ptrState.savedFlexShrink = tabEl.style.flexShrink || "";
            tabEl.style.width = `${draggedSize}px`;
            tabEl.style.minWidth = `${draggedSize}px`;
            tabEl.style.flexShrink = "0";
            ptrState.lockedSize = true;
          }

          if (typeof tabEl.setPointerCapture === "function") {
            try {
              tabEl.setPointerCapture(ev.pointerId);
              ptrState.pointerCaptured = true;
            } catch {}
          }
          tabEl.classList.add("agy-tab--dragging");
          rootEl?.classList?.add("agy-tabstrip--dragging");
        }

        const st = ptrState;
        st.lastPointerEvent = { clientX: ev.clientX, clientY: ev.clientY };

        const crossTarget = detectCrossMonitorTarget(ev);
        if (crossTarget) {
          const wasCross = Boolean(st.crossMonitorTarget);
          st.crossMonitorTarget = crossTarget;
          st.splitZone = "";
          stopAutoScroll(st);
          hideDropIndicator(st);
          if (!wasCross && st.curIndex !== st.initialIndex) {
            restoreDomOrder(st);
          }
          updateSplitDropOverlay(crossTarget.monitorNum === 2 ? "monitor-2" : "monitor-1");
          if (typeof publishCrossWindowDragState === "function") {
            publishCrossWindowDragState(st.id, { targetSide: crossTarget.targetSide });
          }
          const ox = ev.clientX - st.startX;
          const oy = ev.clientY - st.startY;
          tabEl.style.transition = "none";
          tabEl.style.transform = `translate3d(${ox}px, ${oy}px, 0) scale(0.96)`;
          return;
        }
        if (st.crossMonitorTarget) {
          st.crossMonitorTarget = null;
          clearCrossWindowDragState();
          removeSplitDropOverlay();
        }

        const stripRect = st.stripRect;
        const orthoDelta = st.vertical
          ? Math.abs(ev.clientX - st.startX)
          : Math.abs(ev.clientY - st.startY);
        const pulledOut =
          typeof callbacks.onDropSplitPane === "function" &&
          stripRect &&
          orthoDelta >= 56 &&
          (st.vertical
            ? ev.clientX < stripRect.left - 64 || ev.clientX > stripRect.right + 64
            : ev.clientY < stripRect.top - 64 || ev.clientY > stripRect.bottom + 64);

        if (pulledOut) {
          const zone = computeSplitDropZone({ clientX: ev.clientX, clientY: ev.clientY });
          const wasPulledOut = Boolean(st.splitZone);
          st.splitZone = zone;
          stopAutoScroll(st);
          hideDropIndicator(st);
          if (!wasPulledOut && st.curIndex !== st.initialIndex) {
            restoreDomOrder(st);
          }
          updateSplitDropOverlay(zone);
          const ox = ev.clientX - st.startX;
          const oy = ev.clientY - st.startY;
          tabEl.style.transition = "none";
          tabEl.style.transform = `translate3d(${ox}px, ${oy}px, 0) scale(0.96)`;
          return;
        }

        if (st.splitZone) {
          st.splitZone = "";
          removeSplitDropOverlay();
        }

        updateAutoScroll(st, st.vertical ? ev.clientY : ev.clientX);
        applyInStripDragPosition(st, ev);
      };

      const onPointerUp = (ev) => {
        if (!ptrState || ev.pointerId !== ptrState.pointerId) return;
        finishPtrDrag(true);
      };

      const onPointerCancel = (ev) => {
        if (!ptrState || ev.pointerId !== ptrState.pointerId) return;
        finishPtrDrag(false);
      };

      tabEl.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        if (inlineRenameConvId) return;
        if (ev.target?.closest?.(".agy-tab-close, .agy-tab-rename-input")) return;
        const parent = tabEl.parentElement;
        if (!parent) return;
        ev.preventDefault();
        if (ptrState) finishPtrDrag(false);
        const abortFn = () => finishPtrDrag(false);
        const syncScroll = () => syncExternalDragScroll(ptrState);
        ptrState = {
          id: tabRef.current.id,
          pinned: tabEl.dataset.pinned === "1",
          vertical: false,
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          el: tabEl,
          parent,
          scrollEl: null,
          cachedScrollRect: null,
          originalEls: [],
          originalIds: [],
          currentSibEls: [],
          initialIndex: -1,
          curIndex: -1,
          targetIndex: -1,
          minIndex: 0,
          maxIndex: 0,
          grabOffset: 0,
          lockedSize: false,
          savedWidth: "",
          savedMinWidth: "",
          savedFlexShrink: "",
          indicatorEl: null,
          autoScrollRaf: null,
          autoScrollDir: 0,
          autoScrollSpeed: 0,
          lastPointerEvent: null,
          active: false,
          pointerCaptured: false,
          abortFn,
          onPointerMove,
          onPointerUp,
          onPointerCancel,
          onWheel: onDragWheel,
          syncScroll,
          onCancelPointerDown: null,
          onContextMenuCancel: null,
          onKeyDown: null,
          onLostPointerCapture: null,
        };
        ptrState.onKeyDown = (kEv) => {
          if (kEv.key === "Escape" && ptrState) {
            kEv.preventDefault();
            kEv.stopPropagation();
            finishPtrDrag(false);
          }
        };
        ptrState.onCancelPointerDown = (pEv) => {
          if (ptrState && ptrState.active && pEv.button === 2) {
            pEv.preventDefault();
            pEv.stopPropagation();
            finishPtrDrag(false);
          }
        };
        ptrState.onContextMenuCancel = (cEv) => {
          if (ptrState && ptrState.active) {
            cEv.preventDefault();
            cEv.stopPropagation();
            finishPtrDrag(false);
          }
        };
        ptrState.onLostPointerCapture = () => {
          if (ptrState) {
            // Keep tracking via window capture-phase listeners instead of aborting the drag.
            ptrState.pointerCaptured = false;
          }
        };
        tabEl.addEventListener("lostpointercapture", ptrState.onLostPointerCapture);
        window.addEventListener("pointermove", onPointerMove, true);
        window.addEventListener("pointerup", onPointerUp, true);
        window.addEventListener("pointercancel", onPointerCancel, true);
        window.addEventListener("pointerdown", ptrState.onCancelPointerDown, true);
        window.addEventListener("contextmenu", ptrState.onContextMenuCancel, true);
        window.addEventListener("wheel", onDragWheel, { capture: true, passive: false });
        document.addEventListener("keydown", ptrState.onKeyDown, true);
        activePtrDragAbort = abortFn;
        activePtrDragWheel = onDragWheel;
        activePtrDragSyncScroll = syncScroll;
      });
    }

    function getTabStatusDescriptor(tab) {
      const ageLabel =
        typeof tab.ageText === "string" && tab.ageText.trim()
          ? tab.ageText.trim()
          : tab.updatedAt > 0
            ? formatCompactAge(tab.updatedAt)
            : "";
      if (tab.running) {
        return { kind: "working", label: "Working", ageLabel };
      }
      if (tab.hasTasks) {
        return { kind: "tasks", label: "Background tasks running", ageLabel };
      }
      if (tab.unread) {
        return { kind: "unread", label: "Unread", ageLabel };
      }
      if (ageLabel) {
        return { kind: `age:${ageLabel}`, label: `Idle ${ageLabel}`, ageLabel };
      }
      return { kind: "none", label: "", ageLabel: "" };
    }

    function createTabStatusElement(status) {
      if (status.kind === "working") {
        const spin = makeSvg("0 0 16 16", [
          { tag: "circle", cx: "8", cy: "8", r: "6", opacity: "0.25", "stroke-width": "2" },
          { d: "M14 8a6 6 0 0 0-6-6", "stroke-width": "2" },
        ]);
        spin.setAttribute("width", "11");
        spin.setAttribute("height", "11");
        spin.setAttribute("class", "agy-tab-status agy-tab-status--working");
        spin.setAttribute("data-status", "working");
        return spin;
      }
      if (status.kind === "tasks") {
        const taskIcon = makeSvg("0 0 16 16", [
          { d: "M3 5l3 3-3 3" },
          { d: "M8.5 11H13" },
        ]);
        taskIcon.setAttribute("width", "11");
        taskIcon.setAttribute("height", "11");
        taskIcon.setAttribute("class", "agy-tab-status agy-tab-status--tasks");
        taskIcon.setAttribute("data-status", "tasks");
        return taskIcon;
      }
      if (status.kind === "unread") {
        const statusDot = document.createElement("span");
        statusDot.className = "agy-tab-status agy-tab-status--unread";
        statusDot.dataset.status = "unread";
        statusDot.setAttribute("aria-hidden", "true");
        return statusDot;
      }
      if (status.kind.startsWith("age:")) {
        const ageEl = document.createElement("span");
        ageEl.className = "agy-tab-age";
        ageEl.textContent = status.ageLabel;
        ageEl.setAttribute("aria-hidden", "true");
        return ageEl;
      }
      return null;
    }

    function patchTabElement(entry, tab, inSplitView) {
      entry.tabRef.current = tab;
      const { el: tabEl, titleEl, closeBtn } = entry;
      const nextActive = tab.active ? "1" : "0";
      if (tabEl.dataset.active !== nextActive) {
        tabEl.dataset.active = nextActive;
        tabEl.setAttribute("aria-selected", tab.active ? "true" : "false");
      }
      const nextRunning = tab.running ? "1" : "0";
      if (tabEl.dataset.running !== nextRunning) tabEl.dataset.running = nextRunning;
      const nextUnread = tab.unread ? "1" : "0";
      if (tabEl.dataset.unread !== nextUnread) tabEl.dataset.unread = nextUnread;
      const nextSplit = inSplitView ? "1" : "0";
      if (tabEl.dataset.splitPane !== nextSplit) tabEl.dataset.splitPane = nextSplit;
      if (tab.hasTasks) {
        if (tabEl.dataset.hasTasks !== "1") tabEl.dataset.hasTasks = "1";
      } else if (tabEl.dataset.hasTasks !== undefined) {
        delete tabEl.dataset.hasTasks;
        tabEl.removeAttribute?.("data-has-tasks");
      }

      const status = getTabStatusDescriptor(tab);
      const displayTitle = stripTrailingAgeFromTitle(tab.title || tab.id, status.ageLabel);
      const nextTooltip = status.label ? `${displayTitle} (${status.label})` : displayTitle;
      if (tabEl.title !== nextTooltip) tabEl.title = nextTooltip;

      if (titleEl && inlineRenameConvId !== tab.id) {
        if (titleEl.textContent !== displayTitle) titleEl.textContent = displayTitle;
      }

      if (!entry.pinned && entry.statusKind !== status.kind) {
        if (entry.statusEl && entry.statusEl.parentNode === tabEl) {
          tabEl.removeChild(entry.statusEl);
        }
        const nextStatusEl = createTabStatusElement(status);
        if (nextStatusEl) {
          if (closeBtn && closeBtn.parentNode === tabEl && typeof tabEl.insertBefore === "function") {
            tabEl.insertBefore(nextStatusEl, closeBtn);
          } else if (closeBtn && closeBtn.parentNode === tabEl && Array.isArray(tabEl.children)) {
            const closeIdx = tabEl.children.indexOf(closeBtn);
            if (closeIdx >= 0) {
              nextStatusEl.parentNode = tabEl;
              tabEl.children.splice(closeIdx, 0, nextStatusEl);
            } else {
              tabEl.appendChild(nextStatusEl);
            }
          } else {
            tabEl.appendChild(nextStatusEl);
          }
        }
        entry.statusEl = nextStatusEl;
        entry.statusKind = status.kind;
      }

      if (closeBtn) {
        const nextAria = inSplitView
          ? `Remove ${tab.title || "tab"} from split view`
          : `Close ${tab.title || "tab"}`;
        const nextCloseTitle = inSplitView ? "Remove from split view" : "Close tab (unpin)";
        if (closeBtn.getAttribute("aria-label") !== nextAria) {
          closeBtn.setAttribute("aria-label", nextAria);
        }
        if (closeBtn.title !== nextCloseTitle) closeBtn.title = nextCloseTitle;
      }
    }

    function createTabElement(tab, { pinned = false, splitIds = null } = {}) {
      const tabRef = { current: tab };
      const tabEl = document.createElement("div");
      tabEl.className = pinned ? "agy-tab agy-tab--pinned" : "agy-tab";
      tabEl.setAttribute("role", "tab");
      tabEl.setAttribute("tabindex", "0");
      tabEl.setAttribute("draggable", "false");
      tabEl.dataset.convId = tab.id;
      tabEl.dataset.active = tab.active ? "1" : "0";
      tabEl.dataset.running = tab.running ? "1" : "0";
      tabEl.dataset.unread = tab.unread ? "1" : "0";
      tabEl.setAttribute("aria-selected", tab.active ? "true" : "false");
      const openSplitIds = Array.isArray(splitIds) ? splitIds : getOpenSplitIds();
      const inSplitView = openSplitIds.length > 1 && openSplitIds.includes(tab.id);
      tabEl.dataset.splitPane = inSplitView ? "1" : "0";
      if (pinned) tabEl.dataset.pinned = "1";
      const status = getTabStatusDescriptor(tab);
      const displayTitle = stripTrailingAgeFromTitle(tab.title || tab.id, status.ageLabel);
      tabEl.title = status.label ? `${displayTitle} (${status.label})` : displayTitle;
      if (tab.hasTasks) tabEl.dataset.hasTasks = "1";

      let titleEl = null;
      let statusEl = null;
      let closeBtn = null;

      if (pinned) {
        const mono = document.createElement("span");
        mono.className = "agy-tab-monogram";
        mono.textContent = getMonogram(displayTitle);
        tabEl.appendChild(mono);
      } else {
        titleEl = document.createElement("span");
        titleEl.className = "agy-tab-title";
        titleEl.textContent = displayTitle;
        tabEl.appendChild(titleEl);
        statusEl = createTabStatusElement(status);
        if (statusEl) tabEl.appendChild(statusEl);
      }

      if (!pinned) {
        closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "agy-tab-close";
        closeBtn.appendChild(makeCloseIcon());
        if (inSplitView) {
          closeBtn.setAttribute("aria-label", `Remove ${tab.title || "tab"} from split view`);
          closeBtn.title = "Remove from split view";
        } else {
          closeBtn.setAttribute("aria-label", `Close ${tab.title || "tab"}`);
          closeBtn.title = "Close tab (unpin)";
        }
        closeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (tabEl.dataset.splitPane === "1") {
            handleRemoveFromSplitView(tabRef.current);
          } else {
            handleCloseTab(tabRef.current);
          }
        });
        tabEl.appendChild(closeBtn);
      }

      const blockTabMiddleEvent = (ev) => {
        if (ev.button !== 1) return false;
        if (ev.target?.closest?.("input, textarea")) return false;
        middleClickPasteBlockUntil = Date.now() + MIDDLE_CLICK_PASTE_GUARD_MS;
        ev.preventDefault();
        ev.stopPropagation();
        return true;
      };
      tabEl.addEventListener("pointerdown", blockTabMiddleEvent);
      tabEl.addEventListener("mousedown", blockTabMiddleEvent);
      tabEl.addEventListener("pointerup", blockTabMiddleEvent);
      tabEl.addEventListener("mouseup", blockTabMiddleEvent);
      tabEl.addEventListener("auxclick", (ev) => {
        if (!blockTabMiddleEvent(ev)) return;
        if (ev.target?.closest?.(".agy-tab-close")) return;
        const curTab = tabRef.current;
        if (!curTab || !curTab.id) return;
        if (tabEl.dataset.splitPane === "1") {
          handleRemoveFromSplitView(curTab);
        } else {
          handleCloseTab(curTab);
        }
      });
      tabEl.addEventListener("click", (ev) => handleSelectTab(tabRef.current, ev));
      tabEl.addEventListener("dblclick", (ev) => {
        const curTab = tabRef.current;
        if (!curTab || !curTab.id) return;
        const openIds = getOpenSplitIds();
        if (openIds.length > 1 && openIds.includes(curTab.id)) {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof callbacks.onFocusOnlyTab === "function") {
            callbacks.onFocusOnlyTab(curTab.id, curTab);
          } else {
            navigateFallback(`/c/${encodeURIComponent(curTab.id)}`);
          }
        }
      });
      tabEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          handleSelectTab(tabRef.current, ev);
        }
      });

      bindTabDragHandlers(tabEl, tabRef);
      tabRefsById.set(tab.id, {
        el: tabEl,
        tabRef,
        titleEl,
        statusEl,
        statusKind: status.kind,
        closeBtn,
        pinned: Boolean(pinned),
      });
      return tabEl;
    }

    function createGroupElement(entry) {
      const { group, tabs } = entry;
      const groupEl = document.createElement("div");
      groupEl.className = "agy-tab-group";
      groupEl.dataset.groupId = group.id;
      groupEl.dataset.collapsed = group.collapsed ? "1" : "0";
      groupEl.style.setProperty("--agy-group-color", getGroupColorHex(group.color));

      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "agy-tab-group-pill";
      pill.dataset.groupId = group.id;
      pill.setAttribute("aria-expanded", group.collapsed ? "false" : "true");
      pill.title = group.folderPath ? `${group.name} (${group.folderPath})` : group.name;

      const nameEl = document.createElement("span");
      nameEl.className = "agy-tab-group-name";
      nameEl.textContent = group.name;
      pill.appendChild(nameEl);

      const countEl = document.createElement("span");
      countEl.className = "agy-tab-group-count";
      countEl.textContent = String(tabs.length);
      pill.appendChild(countEl);

      pill.addEventListener("click", () => {
        commitState(toggleGroupCollapsed(state, group.id));
      });

      pill.addEventListener("dragover", (ev) => {
        const draggedId = readDraggedConvId(ev);
        if (!draggedId) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
        pill.setAttribute("data-drop-target", "1");
      });

      pill.addEventListener("dragleave", (ev) => {
        if (!pill.contains(ev.relatedTarget)) {
          pill.removeAttribute("data-drop-target");
        }
      });

      pill.addEventListener("drop", (ev) => {
        const draggedId = readDraggedConvId(ev);
        if (!draggedId) return;
        ev.preventDefault();
        ev.stopPropagation();
        clearDropIndicators();
        let next = sanitizeTabStripState(state);
        if (next.pinnedIds.includes(draggedId)) {
          next.pinnedIds = next.pinnedIds.filter((id) => id !== draggedId);
        }
        next = assignTabToGroup(next, draggedId, group.id);
        dragState = null;
        commitState(next);
        syncNativeSidebarPinnedOrder(next.tabOrder);
      });

      groupEl.appendChild(pill);

      const membersEl = document.createElement("div");
      membersEl.className = "agy-tab-group-members";
      membersEl.hidden = Boolean(group.collapsed);
      for (const tab of tabs) {
        membersEl.appendChild(createTabElement(tab, { pinned: false }));
      }
      groupEl.appendChild(membersEl);
      return groupEl;
    }

    function ensureElements() {
      const parent = mountContainer || document.body;
      if (!parent) return false;

      if (!rootEl) {
        rootEl = document.createElement("div");
        rootEl.id = ROOT_ID;
        rootEl.setAttribute("role", "tablist");
        rootEl.setAttribute("aria-label", "Conversation tab bar");
      }
      if (typeof document.querySelectorAll === "function") {
        for (const el of document.querySelectorAll(`#${ROOT_ID}`)) {
          if (el !== rootEl && el.parentNode) el.parentNode.removeChild(el);
        }
      }
      if (!rootEl.parentNode || (typeof rootEl.isConnected === "boolean" && !rootEl.isConnected)) {
        parent.appendChild(rootEl);
      }

      if (!restorePillEl) {
        restorePillEl = document.createElement("button");
        restorePillEl.type = "button";
        restorePillEl.id = RESTORE_PILL_ID;
        restorePillEl.className = "agy-sidebar-restore-pill";
        restorePillEl.addEventListener("click", () => {
          commitState({ ...state, visible: true });
        });
      }
      if (typeof document.querySelectorAll === "function") {
        for (const el of document.querySelectorAll(`#${RESTORE_PILL_ID}`)) {
          if (el !== restorePillEl && el.parentNode) el.parentNode.removeChild(el);
        }
      }
      if (
        !restorePillEl.parentNode ||
        (typeof restorePillEl.isConnected === "boolean" && !restorePillEl.isConnected)
      ) {
        parent.appendChild(restorePillEl);
      }

      return true;
    }

    function render() {
      if (inlineRenameConvId) {
        const renameInput = rootEl?.querySelector?.(".agy-tab-rename-input");
        if (!renameInput || (typeof renameInput.isConnected === "boolean" && !renameInput.isConnected)) {
          inlineRenameConvId = "";
        }
      }
      if (tabDragActive || inlineRenameConvId) {
        scheduleRefresh();
        return;
      }
      if (!mounted || !ensureElements()) return;

      if (typeof tagNativeSidebarShell === "function") {
        tagNativeSidebarShell();
      }
      applyDocumentAttrs();

      const horiz = Boolean(state.tabBarEnabled);
      if (!horiz) {
        clearHiddenSidebarPinned();
        rootEl.hidden = true;
        restorePillEl.hidden = true;
        lastRenderSignature = "";
        lastStructureSignature = "";
        tabRefsById.clear();
        return;
      }

      const allTabs = getEffectiveTabs();
      const mmInfo = getEffectiveMultiMonitor();
      const mmSpanActive = Boolean(
        mmInfo.active &&
          state.tabBarEnabled &&
          (mmInfo.windowRole === "primary" || mmInfo.windowRole === "secondary")
      );
      if (mmSpanActive && mmInfo.windowRole === "primary" && !(dataOverride && Array.isArray(dataOverride.tabs))) {
        publishSharedTabs(allTabs);
      }
      let mmSpanSide = "";
      let mmHasOverflow = false;
      let mmSplitIdx = allTabs.length;
      let mmOrderedIdsKey = "";
      let mmSlice = null;
      let tabs = allTabs;
      // Preserve stable visual order across clicks and ListConversations updateTime re-sorts.
      const seenSet = new Set(stableSeenOrder);
      for (const t of allTabs) {
        const tid = normalizeId(t?.id);
        if (tid && !seenSet.has(tid)) {
          seenSet.add(tid);
          stableSeenOrder.push(tid);
        }
      }
      const effectiveDisplayState = {
        ...state,
        tabOrder: uniqueStringList([...(state.tabOrder || []), ...stableSeenOrder]),
      };

      if (mmSpanActive) {
        const isLeftHalf = mmInfo.swapMonitors
          ? mmInfo.windowRole === "secondary"
          : mmInfo.windowRole === "primary";
        const effectiveTrackW = isLeftHalf ? cachedLeftTrackWidth : 0;
        const effectiveSynced = isLeftHalf ? null : syncedMmSpan || loadMmSpanState();
        mmSlice = computeMultiMonitorTabSlice({
          allTabs,
          state: effectiveDisplayState,
          windowRole: mmInfo.windowRole,
          swapMonitors: mmInfo.swapMonitors,
          leftTrackWidth: effectiveTrackW,
          syncedSplit: effectiveSynced,
          measureTabWidth: (tab) => measuredTabWidths.get(normalizeId(tab.id)) || 0,
        });
        mmSpanSide = mmSlice.mmSpanSide;
        mmHasOverflow = mmSlice.hasOverflow;
        mmSplitIdx = mmSlice.splitIdx;
        mmOrderedIdsKey = mmSlice.tabIdsKey;
        tabs = mmSlice.tabs;
        if (mmSlice.isLeftHalf) {
          publishMmSpanState(mmSlice, effectiveTrackW);
        }
      }
      lastRenderedTabs = tabs;
      const model = buildOrderedTabRenderModel(tabs, effectiveDisplayState);
      const profile = getEffectiveProfile();
      const barPos = state.tabBarPosition === "bottom" ? "bottom" : "top";
      const hasWinControls = Boolean(
        barPos === "top" &&
          typeof window !== "undefined" &&
          window.electronNative &&
          typeof window.electronNative.minimize === "function"
      );

      const tabsSig = tabs
        .map(
          (t) =>
            `${normalizeId(t.id)}|${t.title || ""}|${t.active ? 1 : 0}|${t.running ? 1 : 0}|${t.hasTasks ? 1 : 0}|${t.unread ? 1 : 0}|${t.pinned ? 1 : 0}|${t.ageText || ""}`
        )
        .join(";");
      const groupsSig = Object.keys(state.groups || {})
        .sort()
        .map((gid) => {
          const g = state.groups[gid];
          return `${g.id}|${g.name}|${g.folderPath}|${g.color}|${g.collapsed ? 1 : 0}`;
        })
        .join(";");
      const mapSig = Object.keys(state.tabGroupMap || {})
        .sort()
        .map((cid) => `${cid}:${state.tabGroupMap[cid]}`)
        .join(",");
      const openSplitIds = getOpenSplitIds();
      const splitSig = openSplitIds.join("+");
      const profileSig = `${profile.name}|${profile.plan}|${profile.avatarUrl}|${profile.initial}`;
      const modelOrderSig = [
        model.pinned.map((t) => t.id).join(","),
        model.entries
          .map((e) => (e.kind === "group" ? `g:${e.group.id}:${e.tabs.map((t) => t.id).join(",")}` : `t:${e.tab.id}`))
          .join(";"),
      ].join("|");
      const structureSig = [
        barPos,
        state.tabBarEnabled ? 1 : 0,
        state.sidebarVisible ? 1 : 0,
        state.sidebarPosition,
        mmInfo.active ? 1 : 0,
        mmInfo.windowRole,
        mmInfo.swapMonitors ? 1 : 0,
        mmSpanSide,
        mmHasOverflow ? 1 : 0,
        mmSplitIdx,
        mmOrderedIdsKey,
        (state.tabOrder || []).join(","),
        mapSig,
        groupsSig,
        profileSig,
        hasWinControls ? 1 : 0,
        modelOrderSig,
      ].join("\n");
      const renderSig = `${structureSig}\n${splitSig}\n${tabsSig}`;
      const existingChildCount = rootEl.childElementCount ?? rootEl.children?.length ?? 0;
      if (
        renderSig === lastRenderSignature &&
        existingChildCount > 0 &&
        rootEl.hidden === !state.tabBarEnabled &&
        rootEl.dataset?.pos === barPos
      ) {
        return;
      }

      // Fast path: when tab structure, order, groups, and chrome are unchanged (e.g. rapid thread
      // switches or status ticks), patch existing tab elements in place without tearing down DOM.
      const canPatchInPlace =
        structureSig === lastStructureSignature &&
        existingChildCount > 0 &&
        currentTabsTrackEl &&
        rootEl.hidden === !state.tabBarEnabled &&
        rootEl.dataset?.pos === barPos &&
        tabs.every((t) => tabRefsById.has(normalizeId(t.id)));

      if (canPatchInPlace) {
        lastRenderSignature = renderSig;
        const splitSet = openSplitIds.length > 1 ? new Set(openSplitIds) : null;
        for (const tab of tabs) {
          const id = normalizeId(tab.id);
          const entry = tabRefsById.get(id);
          if (entry) {
            patchTabElement(entry, tab, Boolean(splitSet && splitSet.has(id)));
          }
        }
        const activeTabObj = tabs.find((t) => t.active);
        const activeId = activeTabObj ? normalizeId(activeTabObj.id) : "";
        if (activeId && activeId !== lastActiveConvId) {
          lastActiveConvId = activeId;
          const activeEl = tabRefsById.get(activeId)?.el || null;
          if (activeEl && typeof activeEl.scrollIntoView === "function") {
            const scrollIntoViewSafe = () => {
              try {
                activeEl.scrollIntoView({ inline: "nearest", block: "nearest" });
              } catch (_err) {
                // Ignore scrollIntoView errors in synthetic DOMs.
              }
            };
            if (typeof window.requestAnimationFrame === "function") {
              if (layoutRafId !== null && typeof window.cancelAnimationFrame === "function") {
                window.cancelAnimationFrame(layoutRafId);
              }
              layoutRafId = window.requestAnimationFrame(() => {
                layoutRafId = null;
                if (!mounted) return;
                scrollIntoViewSafe();
                updateScrollIndicators();
              });
            } else {
              scrollIntoViewSafe();
              updateScrollIndicators();
            }
          }
        }
        return;
      }

      lastRenderSignature = renderSig;
      lastStructureSignature = structureSig;

      rootEl.className = `agy-tabstrip agy-tabstrip--${barPos}`;
      rootEl.dataset.pos = barPos;
      if (mmSpanSide) {
        rootEl.dataset.mmSpan = mmSpanSide;
        rootEl.dataset.mmHasOverflow = mmHasOverflow ? "1" : "0";
      } else {
        delete rootEl.dataset.mmSpan;
        delete rootEl.dataset.mmHasOverflow;
        rootEl.removeAttribute?.("data-mm-span");
        rootEl.removeAttribute?.("data-mm-has-overflow");
      }
      rootEl.hidden = !state.tabBarEnabled;
      if (!state.tabBarEnabled) {
        clearHiddenSidebarPinned();
      }
      restorePillEl.hidden = true;

      if (currentTabsTrackEl) {
        if (Number.isFinite(currentTabsTrackEl.scrollLeft)) {
          savedScrollLeft = currentTabsTrackEl.scrollLeft;
        }
        if (Number.isFinite(currentTabsTrackEl.scrollTop)) {
          savedScrollTop = currentTabsTrackEl.scrollTop;
        }
      }

      tabRefsById.clear();
      rootEl.textContent = "";

      const tabsTrack = document.createElement("div");
      tabsTrack.className = "agy-tabstrip-tabs";

      for (const tab of model.pinned) {
        tabsTrack.appendChild(createTabElement(tab, { pinned: false, splitIds: openSplitIds }));
      }
      for (const entry of model.entries) {
        if (entry.kind === "group") {
          tabsTrack.appendChild(createGroupElement(entry));
        } else {
          tabsTrack.appendChild(createTabElement(entry.tab, { pinned: false, splitIds: openSplitIds }));
        }
      }

      const viewportEl = document.createElement("div");
      viewportEl.className = "agy-tabstrip-viewport";
      viewportEl.dataset.canScrollLeft = "0";
      viewportEl.dataset.canScrollRight = "0";

      const scrollLeftBtn = document.createElement("button");
      scrollLeftBtn.type = "button";
      scrollLeftBtn.className = "agy-tabstrip-scroll-btn agy-tabstrip-scroll-btn--left";
      scrollLeftBtn.title = "Scroll tabs left";
      scrollLeftBtn.setAttribute("aria-label", "Scroll tabs left");
      scrollLeftBtn.appendChild(makeChevronIcon("left"));
      scrollLeftBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (typeof tabsTrack.scrollBy === "function") {
          tabsTrack.scrollBy({ left: -220, behavior: "smooth" });
        } else {
          tabsTrack.scrollLeft = Math.max(0, (tabsTrack.scrollLeft || 0) - 220);
        }
        savedScrollLeft = tabsTrack.scrollLeft || 0;
        updateScrollIndicators();
      });

      const scrollRightBtn = document.createElement("button");
      scrollRightBtn.type = "button";
      scrollRightBtn.className = "agy-tabstrip-scroll-btn agy-tabstrip-scroll-btn--right";
      scrollRightBtn.title = "Scroll tabs right";
      scrollRightBtn.setAttribute("aria-label", "Scroll tabs right");
      scrollRightBtn.appendChild(makeChevronIcon("right"));
      scrollRightBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (typeof tabsTrack.scrollBy === "function") {
          tabsTrack.scrollBy({ left: 220, behavior: "smooth" });
        } else {
          tabsTrack.scrollLeft = (tabsTrack.scrollLeft || 0) + 220;
        }
        savedScrollLeft = tabsTrack.scrollLeft || 0;
        updateScrollIndicators();
      });

      const newBtn = document.createElement("button");
      newBtn.type = "button";
      newBtn.className = "agy-tabstrip-new";
      newBtn.appendChild(makePlusIcon());
      if (!state.tabBarEnabled && (state.position === "left" || state.position === "right")) {
        const newLabel = document.createElement("span");
        newLabel.className = "agy-tabstrip-new-label";
        newLabel.textContent = "New Chat";
        newBtn.appendChild(newLabel);
      }
      newBtn.title = "New chat";
      newBtn.setAttribute("aria-label", "New chat");
      newBtn.addEventListener("click", () => handleNewChat());

      tabsTrack.addEventListener("dragover", (ev) => {
        const draggedId = readDraggedConvId(ev);
        if (!draggedId) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
        const horizontal = state.tabBarEnabled
          ? state.tabBarPosition === "top" || state.tabBarPosition === "bottom"
          : state.position === "top" || state.position === "bottom";
        updateHtml5AutoScroll(tabsTrack, horizontal ? ev.clientX : ev.clientY, !horizontal);
      });

      tabsTrack.addEventListener("dragleave", (ev) => {
        if (!ev.relatedTarget || !tabsTrack.contains(ev.relatedTarget)) {
          stopHtml5AutoScroll();
        }
      });

      tabsTrack.addEventListener("drop", (ev) => {
        stopHtml5AutoScroll();
        if (ev.target !== tabsTrack) return;
        const draggedId = readDraggedConvId(ev);
        if (!draggedId) return;
        ev.preventDefault();
        ev.stopPropagation();
        clearDropIndicators();
        removeSplitDropOverlay();
        let next = sanitizeTabStripState(state);
        next.pinnedIds = next.pinnedIds.filter((id) => id !== draggedId);
        delete next.tabGroupMap[draggedId];
        const currentOrder = getCurrentNonPinnedTabIds().filter((id) => id !== draggedId);
        currentOrder.push(draggedId);
        next.tabOrder = currentOrder;
        dragState = null;
        commitState(next);
        syncNativeSidebarPinnedOrder(next.tabOrder);
      });

      tabsTrack.addEventListener(
        "wheel",
        (ev) => {
          if (ev.__agyDragWheelHandled) return;
          if (tabDragActive && typeof activePtrDragWheel === "function") {
            activePtrDragWheel(ev);
            return;
          }
          const horizontal = state.tabBarEnabled
            ? state.tabBarPosition === "top" || state.tabBarPosition === "bottom"
            : state.position === "top" || state.position === "bottom";
          if (!horizontal) return;
          const maxScroll = Math.max(0, (tabsTrack.scrollWidth || 0) - (tabsTrack.clientWidth || 0));
          if (maxScroll <= 0) return;
          let dx = Number(ev.deltaX) || 0;
          let dy = Number(ev.deltaY) || 0;
          if (ev.deltaMode === 1) {
            dx *= 16;
            dy *= 16;
          } else if (ev.deltaMode === 2) {
            const page = Number(tabsTrack.clientWidth) || 300;
            dx *= page;
            dy *= page;
          }
          const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
          if (!delta) return;
          ev.preventDefault?.();
          const nextLeft = Math.max(0, Math.min(maxScroll, (tabsTrack.scrollLeft || 0) + delta));
          tabsTrack.scrollLeft = nextLeft;
          savedScrollLeft = nextLeft;
          updateScrollIndicators();
        },
        { passive: false }
      );

      tabsTrack.addEventListener("scroll", () => {
        savedScrollLeft = tabsTrack.scrollLeft || 0;
        savedScrollTop = tabsTrack.scrollTop || 0;
        if (tabDragActive && typeof activePtrDragSyncScroll === "function") {
          activePtrDragSyncScroll();
        }
        updateScrollIndicators();
      }, { passive: true });

      const scrollFadeLeftEl = document.createElement("div");
      scrollFadeLeftEl.className = "agy-tabstrip-scroll-fade agy-tabstrip-scroll-fade--left";
      scrollFadeLeftEl.setAttribute("aria-hidden", "true");

      const scrollFadeRightEl = document.createElement("div");
      scrollFadeRightEl.className = "agy-tabstrip-scroll-fade agy-tabstrip-scroll-fade--right";
      scrollFadeRightEl.setAttribute("aria-hidden", "true");

      viewportEl.appendChild(scrollLeftBtn);
      viewportEl.appendChild(tabsTrack);
      viewportEl.appendChild(scrollFadeLeftEl);
      viewportEl.appendChild(scrollFadeRightEl);
      viewportEl.appendChild(scrollRightBtn);
      viewportEl.appendChild(newBtn);

      const actionsEl = document.createElement("div");
      actionsEl.className = "agy-tabstrip-actions";

      if (!state.sidebarVisible) {
        const profileBtn = document.createElement("button");
        profileBtn.type = "button";
        profileBtn.className = "agy-tabstrip-profile";
        profileBtn.title = `${profile.name} \u00b7 ${profile.plan}`;
        profileBtn.setAttribute("aria-label", `${profile.name} ${profile.plan}`);

        if (profile.avatarUrl) {
          const avatar = document.createElement("img");
          avatar.className = "agy-tabstrip-profile-avatar";
          avatar.src = profile.avatarUrl;
          avatar.alt = profile.name;
          profileBtn.appendChild(avatar);
        } else {
          const dot = document.createElement("span");
          dot.className = "agy-tabstrip-profile-avatar-dot";
          dot.textContent = profile.initial;
          dot.setAttribute("aria-hidden", "true");
          profileBtn.appendChild(dot);
        }

        const profileText = document.createElement("span");
        profileText.className = "agy-tabstrip-profile-text";

        const profileName = document.createElement("span");
        profileName.className = "agy-tabstrip-profile-name";
        profileName.textContent = profile.name;
        profileText.appendChild(profileName);

        const profileSep = document.createElement("span");
        profileSep.className = "agy-tabstrip-profile-sep";
        profileSep.setAttribute("aria-hidden", "true");
        profileSep.textContent = "\u00b7";
        profileText.appendChild(profileSep);

        const profilePlan = document.createElement("span");
        profilePlan.className = "agy-tabstrip-profile-plan";
        profilePlan.textContent = profile.plan;
        profileText.appendChild(profilePlan);

        profileBtn.appendChild(profileText);

        profileBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof callbacks.openProfileMenu === "function") {
            callbacks.openProfileMenu(profileBtn);
          }
        });
        actionsEl.appendChild(profileBtn);
      }

      if (hasWinControls) {
        const winControls = document.createElement("div");
        winControls.className = "agy-tabstrip-wincontrols";
        const mkWinBtn = (action, label, onClick) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `agy-tabstrip-winbtn agy-tabstrip-winbtn--${action}`;
          b.title = label;
          b.setAttribute("aria-label", label);
          b.appendChild(makeWindowControlSvg(action));
          b.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onClick();
          });
          return b;
        };
        winControls.appendChild(
          mkWinBtn("minimize", "Minimize", () => {
            void window.electronNative.minimize?.();
          })
        );
        winControls.appendChild(
          mkWinBtn("maximize", "Maximize", () => {
            const en = window.electronNative;
            if (typeof en.isMaximized === "function") {
              void Promise.resolve(en.isMaximized())
                .then((isMax) => (isMax ? en.unmaximize?.() : en.maximize?.()))
                .catch(() => en.maximize?.());
            } else {
              void en.maximize?.();
            }
          })
        );
        winControls.appendChild(
          mkWinBtn("close", "Close", () => {
            void window.electronNative.close?.();
          })
        );
        actionsEl.appendChild(winControls);
      }

      rootEl.appendChild(viewportEl);
      rootEl.appendChild(actionsEl);

      currentViewportEl = viewportEl;
      currentTabsTrackEl = tabsTrack;
      tabsTrack.scrollLeft = savedScrollLeft;
      tabsTrack.scrollTop = savedScrollTop;

      const activeTabObj = tabs.find((t) => t.active);
      const activeId = activeTabObj ? normalizeId(activeTabObj.id) : "";
      if (activeId && activeId !== lastActiveConvId) {
        lastActiveConvId = activeId;
        const activeEl = tabsTrack.querySelector?.(`[data-conv-id="${activeId.replace(/["\\]/g, "\\$&")}"]`);
        if (activeEl && typeof activeEl.scrollIntoView === "function") {
          try {
            activeEl.scrollIntoView({ inline: "nearest", block: "nearest" });
          } catch (_err) {
            // Ignore scrollIntoView errors in synthetic DOMs.
          }
        }
      }

      const measureLeftSpanAndSync = () => {
        if (!mmSpanActive || !mmSlice || !mmSlice.isLeftHalf || !currentViewportEl) return;
        let dirty = false;
        const nextW = Math.max(0, Math.floor(currentViewportEl.clientWidth || 0));
        if (nextW > 0 && nextW !== cachedLeftTrackWidth) {
          cachedLeftTrackWidth = nextW;
          dirty = true;
        }
        if (currentTabsTrackEl && typeof currentTabsTrackEl.querySelectorAll === "function") {
          for (const el of currentTabsTrackEl.querySelectorAll(".agy-tab")) {
            const cid = normalizeId(el?.dataset?.convId);
            if (!cid || typeof el.getBoundingClientRect !== "function") continue;
            const rect = el.getBoundingClientRect();
            const w = rect && Number.isFinite(rect.width) ? Math.ceil(rect.width) : 0;
            if (w > 24 && w <= 220 && measuredTabWidths.get(cid) !== w) {
              measuredTabWidths.set(cid, w);
              dirty = true;
            }
          }
        }
        const adjustKey = `${mmSlice.tabIdsKey}|${cachedLeftTrackWidth}`;
        if (adjustKey !== lastSpanAdjustSig) {
          lastSpanAdjustSig = adjustKey;
          spanMeasureAdjustments = 0;
        }
        if (dirty && spanMeasureAdjustments < 2) {
          spanMeasureAdjustments += 1;
          render();
        }
      };

      const orderedSidebarIds =
        Array.isArray(state.tabOrder) && state.tabOrder.length > 0
          ? [
              ...state.tabOrder,
              ...tabs.map((t) => normalizeId(t.id)).filter((id) => id && !state.tabOrder.includes(id)),
            ]
          : [];
      if (orderedSidebarIds.length > 0) {
        syncNativeSidebarPinnedOrder(orderedSidebarIds);
      }
      bindNativeSidebarDragReorder();
      if (typeof window.requestAnimationFrame === "function") {
        if (layoutRafId !== null && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(layoutRafId);
        }
        layoutRafId = window.requestAnimationFrame(() => {
          layoutRafId = null;
          if (!mounted) return;
          syncStaticClusterOffset();
          syncRightClusterClearance();
          updateScrollIndicators();
          measureLeftSpanAndSync();
        });
      } else {
        syncStaticClusterOffset();
        syncRightClusterClearance();
        updateScrollIndicators();
        measureLeftSpanAndSync();
      }
    }

    function isIgnoredContextTarget(target) {
      if (!target || typeof target.closest !== "function") return true;
      if (
        target.closest(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""], pre, code, [role="dialog"], [aria-modal="true"], .modal'
        )
      ) {
        return true;
      }
      if (menuEl && menuEl.contains(target)) return true;
      return false;
    }

    function resolveContextTarget(el) {
      if (!el || typeof el.closest !== "function") return null;

      if (rootEl && rootEl.contains(el)) {
        const pill = el.closest(".agy-tab-group-pill");
        if (pill && pill.dataset.groupId) {
          return { kind: "group", groupId: pill.dataset.groupId };
        }
        const tabEl = el.closest(".agy-tab");
        if (tabEl && tabEl.dataset.convId) {
          const convId = tabEl.dataset.convId;
          const tab =
            lastRenderedTabs.find((t) => normalizeId(t.id) === convId) || { id: convId };
          return { kind: "tab", convId, tab };
        }
        return { kind: "bar" };
      }

      if (restorePillEl && restorePillEl.parentNode && restorePillEl.contains(el)) {
        return { kind: "bar" };
      }

      {
        const nav = el.closest(
          '[role="navigation"][aria-label="Sidebar"], [data-agy-native-sidebar-wrap="1"], [data-sidebar-section-id]'
        );
        if (nav) {
          // Preserve native conversation row context menus and interactive inputs.
          if (
            el.closest(
              '[data-testid="conversation-row-sidebar"], [data-sidebar-row-id], a[href*="/c/"], button, [role="menuitem"]'
            )
          ) {
            return null;
          }
          return { kind: "bar" };
        }
      }

      return null;
    }

    function closeContextMenu() {
      if (menuEl && menuEl.parentNode) {
        menuEl.parentNode.removeChild(menuEl);
      }
      menuEl = null;
    }

    function createMenuSectionLabel(text) {
      const label = document.createElement("div");
      label.className = "agy-ctx-label";
      label.textContent = text;
      return label;
    }

    function createMenuDivider() {
      const div = document.createElement("div");
      div.className = "agy-ctx-divider";
      div.setAttribute("role", "separator");
      return div;
    }

    const CTX_ICONS = {
      rename:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
      unpin:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l20 20"/><path d="M12 17v5"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/><path d="M15 9.34V6h1a2 2 0 0 0 0-4H7.89"/></svg>',
      archive:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>',
      delete:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
      split:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/></svg>',
      unsplit:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m14 9-3 3 3 3"/></svg>',
      folder:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
      monitor:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/></svg>',
      close:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    };

    function startInlineTabRename(convId, initialTitle) {
      const id = normalizeId(convId);
      if (!id || !rootEl) return false;
      const escapedId = id.replace(/["\\]/g, "\\$&");
      const tabEl =
        tabRefsById.get(id)?.el || rootEl.querySelector?.(`.agy-tab[data-conv-id="${escapedId}"]`);
      const titleEl = tabEl?.querySelector?.(".agy-tab-title");
      if (!tabEl || !titleEl) return false;

      const originalTitle = String(initialTitle || titleEl.textContent || "").trim();
      inlineRenameConvId = id;
      titleEl.textContent = "";

      const input = document.createElement("input");
      input.type = "text";
      input.className = "agy-tab-rename-input";
      input.value = originalTitle;
      input.setAttribute("aria-label", "Rename conversation");

      const stop = (ev) => ev.stopPropagation();
      input.addEventListener("pointerdown", stop);
      input.addEventListener("mousedown", stop);
      input.addEventListener("click", stop);
      input.addEventListener("dblclick", stop);

      let finished = false;
      const finish = (commit) => {
        if (finished) return;
        finished = true;
        const nextTitle = String(input.value || "").replace(/\s+/g, " ").trim();
        if (input.parentNode === titleEl) {
          titleEl.removeChild(input);
        }
        inlineRenameConvId = "";
        if (commit && nextTitle && nextTitle !== originalTitle) {
          renameConversation(id, nextTitle);
          return;
        }
        titleEl.textContent = originalTitle;
        lastRenderSignature = "";
        render();
      };

      input.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          finish(true);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          finish(false);
        }
      });
      input.addEventListener("blur", () => finish(true));

      titleEl.appendChild(input);
      const focusInput = () => {
        if (finished) return;
        input.focus();
        input.select?.();
      };
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(focusInput);
      } else {
        focusInput();
      }
      return true;
    }

    function createMenuItem(
      label,
      { iconSvg = "", checked = false, dotHex = "", danger = false, onClick } = {}
    ) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = danger
        ? "agy-ctx-item agy-overlay-item agy-ctx-item--danger"
        : "agy-ctx-item agy-overlay-item";
      btn.setAttribute("role", "menuitem");
      if (checked) btn.dataset.checked = "1";

      if (iconSvg || dotHex) {
        const lead = document.createElement("span");
        lead.className = "agy-ctx-lead";
        if (dotHex) {
          const dot = document.createElement("span");
          dot.className = "agy-ctx-dot";
          dot.style.backgroundColor = dotHex;
          lead.appendChild(dot);
        } else {
          lead.innerHTML = iconSvg;
        }
        btn.appendChild(lead);
      }

      const textEl = document.createElement("span");
      textEl.className = "agy-ctx-text";
      textEl.textContent = label;
      btn.appendChild(textEl);

      if (checked) {
        const check = document.createElement("span");
        check.className = "agy-ctx-check";
        check.textContent = "\u2713";
        btn.appendChild(check);
      }

      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (typeof onClick === "function") onClick(ev);
      });
      return btn;
    }

    function positionMenuInViewport(el, x, y) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const margin = 8;
      const rect = el.getBoundingClientRect();
      const maxLeft = Math.max(margin, vw - rect.width - margin);
      const maxTop = Math.max(margin, vh - rect.height - margin);
      el.style.left = `${Math.min(Math.max(margin, x), maxLeft)}px`;
      el.style.top = `${Math.min(Math.max(margin, y), maxTop)}px`;
    }

    function buildInlineGroupForm({ mode, convId, group, onDone }) {
      const wrap = document.createElement("div");
      wrap.className = "agy-ctx-inline-form";

      const input = document.createElement("input");
      input.type = "text";
      input.className = "agy-ctx-input";
      input.placeholder = mode === "rename" ? "Group name" : "Folder group name";
      input.value = mode === "rename" && group ? group.name : "";
      wrap.appendChild(input);

      let selectedColor = group ? group.color : "blue";
      if (mode === "create") {
        const swatchRow = document.createElement("div");
        swatchRow.className = "agy-ctx-swatches";
        for (const c of GROUP_COLORS) {
          const sw = document.createElement("button");
          sw.type = "button";
          sw.className = "agy-ctx-swatch";
          sw.style.backgroundColor = c.hex;
          sw.dataset.color = c.id;
          sw.dataset.active = c.id === selectedColor ? "1" : "0";
          sw.setAttribute("aria-label", c.id);
          sw.addEventListener("click", (ev) => {
            ev.stopPropagation();
            selectedColor = c.id;
            for (const other of swatchRow.querySelectorAll(".agy-ctx-swatch")) {
              other.dataset.active = other.dataset.color === selectedColor ? "1" : "0";
            }
          });
          swatchRow.appendChild(sw);
        }
        wrap.appendChild(swatchRow);
      }

      const btnRow = document.createElement("div");
      btnRow.className = "agy-ctx-form-actions";

      const submitBtn = document.createElement("button");
      submitBtn.type = "button";
      submitBtn.className = "agy-ctx-form-btn agy-ctx-form-btn--primary";
      submitBtn.textContent = mode === "rename" ? "Save" : "Create";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "agy-ctx-form-btn";
      cancelBtn.textContent = "Cancel";

      const submit = () => {
        const name = input.value.trim();
        if (!name) {
          input.focus();
          return;
        }
        if (mode === "rename" && group) {
          const res = createOrUpdateFolderGroup(state, { id: group.id, name });
          commitState(res.state);
        } else {
          const res = createOrUpdateFolderGroup(state, { name, color: selectedColor });
          let next = res.state;
          if (convId) next = assignTabToGroup(next, convId, res.group.id);
          commitState(next);
        }
        closeContextMenu();
        if (typeof onDone === "function") onDone();
      };

      submitBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        submit();
      });
      cancelBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (typeof onDone === "function") onDone();
        else closeContextMenu();
      });
      input.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          submit();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          if (typeof onDone === "function") onDone();
          else closeContextMenu();
        }
      });

      btnRow.appendChild(cancelBtn);
      btnRow.appendChild(submitBtn);
      wrap.appendChild(btnRow);
      return { wrap, input };
    }

    function getOrderedPinnedIds() {
      const out = [];
      const seen = new Set();
      if (rootEl && typeof rootEl.querySelectorAll === "function") {
        const domTabs = rootEl.querySelectorAll(".agy-tab[data-conv-id]");
        for (let i = 0; i < domTabs.length; i += 1) {
          const id = normalizeId(domTabs[i]?.dataset?.convId);
          if (id && !seen.has(id)) {
            seen.add(id);
            out.push(id);
          }
        }
      }
      if (out.length > 0) return out;
      const fromFn = typeof getPinnedIds === "function" ? getPinnedIds() : [];
      const raw = Array.isArray(fromFn) && fromFn.length > 0
        ? fromFn
        : lastRenderedTabs.filter((t) => t && t.pinned).map((t) => t.id);
      for (const item of raw) {
        const id = normalizeId(item);
        if (id && !seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    }

    function appendPinnedBulkActions(menuContainer, pinnedIds) {
      const count = pinnedIds.length;
      menuContainer.appendChild(
        createMenuItem(`Open All Pinned in Split View (${count})`, {
          iconSvg: CTX_ICONS.split,
          disabled: count === 0,
          onClick: () => {
            if (count === 0) return;
            if (typeof callbacks.onOpenAllPinnedSplit === "function") {
              callbacks.onOpenAllPinnedSplit(pinnedIds);
            } else if (count === 1) {
              navigateFallback(`/c/${encodeURIComponent(pinnedIds[0])}`);
            } else {
              navigateFallback(
                `/c/${pinnedIds.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(pinnedIds[0])}`
              );
            }
            closeContextMenu();
          },
        })
      );
      menuContainer.appendChild(
        createMenuItem(`Open All Pinned Across 2 Monitors (${count})`, {
          iconSvg: CTX_ICONS.monitor,
          disabled: count === 0,
          onClick: () => {
            if (count === 0) return;
            if (typeof callbacks.onOpenAllPinnedAcrossMonitors === "function") {
              callbacks.onOpenAllPinnedAcrossMonitors(pinnedIds);
            } else {
              const bridge = window.agyMultiMonitorBridge || window.__agyMmHotBridge || null;
              if (bridge && typeof bridge.setEnabled === "function") {
                void Promise.resolve(bridge.setEnabled(true, { pinnedIds, replaceKnown: true })).catch(() => {});
              } else if (typeof callbacks.onOpenAllPinnedSplit === "function") {
                callbacks.onOpenAllPinnedSplit(pinnedIds);
              } else {
                navigateFallback(
                  `/c/${pinnedIds.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(pinnedIds[0])}`
                );
              }
            }
            closeContextMenu();
          },
        })
      );
    }

    function openNativeContextMenu(target, { kind, mmInfo, orderedPinnedIds }) {
      const mmBridge = typeof window !== "undefined" ? window.agyMultiMonitorBridge : null;
      const acctBridge = typeof window !== "undefined" ? window.agyAccountBridge : null;
      const invokeNativeMenu =
        mmBridge && typeof mmBridge.showNativeContextMenu === "function"
          ? (menuItems) => mmBridge.showNativeContextMenu(menuItems)
          : acctBridge && typeof acctBridge.listProviderModels === "function"
            ? (menuItems) => acctBridge.listProviderModels("__agy_native_context_menu__", { items: menuItems })
            : null;
      if (!invokeNativeMenu) return false;
      const items = [];
      const actions = new Map();
      let seq = 0;
      const addItem = (desc, fn) => {
        const id = `ctx-${++seq}`;
        items.push({ id, ...desc });
        if (typeof fn === "function") actions.set(id, fn);
      };
      const addSep = () => {
        if (items.length === 0 || items[items.length - 1].type === "separator") return;
        items.push({ type: "separator" });
      };
      const addBulkPinnedItems = () => {
        const count = orderedPinnedIds.length;
        if (count < 2) return;
        addItem({ label: `Open All Pinned in Split View (${count})` }, () => {
          if (typeof callbacks.onOpenAllPinnedSplit === "function") {
            callbacks.onOpenAllPinnedSplit(orderedPinnedIds);
          } else {
            navigateFallback(
              `/c/${orderedPinnedIds.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(orderedPinnedIds[0])}`
            );
          }
        });
        addItem({ label: `Open All Pinned Across 2 Monitors (${count})` }, () => {
          if (typeof callbacks.onOpenAllPinnedAcrossMonitors === "function") {
            callbacks.onOpenAllPinnedAcrossMonitors(orderedPinnedIds);
          } else if (typeof window.agyMultiMonitorBridge?.setEnabled === "function") {
            void Promise.resolve(
              window.agyMultiMonitorBridge.setEnabled(true, { pinnedIds: orderedPinnedIds, replaceKnown: true })
            ).catch(() => {});
          }
        });
      };

      if (kind === "tab" && target.convId) {
        const convId = normalizeId(target.convId);
        const tab = target.tab || { id: convId };
        const currentGroupId = state.tabGroupMap[convId] || "";
        const ctxSplitIds = getOpenSplitIds();
        const ctxInSplitView = ctxSplitIds.length > 1 && ctxSplitIds.includes(convId);

        if (ctxInSplitView) {
          addItem({ label: "Unsplit to Only This Tab" }, () => {
            if (typeof callbacks.onFocusOnlyTab === "function") {
              callbacks.onFocusOnlyTab(convId, tab);
            } else {
              navigateFallback(`/c/${encodeURIComponent(convId)}`);
            }
          });
          addItem({ label: "Unsplit" }, () => handleRemoveFromSplitView(tab));
          addSep();
        }
        addItem({ label: "Rename" }, () => startInlineTabRename(convId, tab.title || ""));
        addItem({ label: "Unpin" }, () => unpinConversation(convId));
        addItem({ label: "Archive" }, () => archiveConversation(convId));
        if (!ctxInSplitView) {
          addItem({ label: "Open in Split Pane" }, () => {
            if (typeof callbacks.onOpenSplitPane === "function") {
              callbacks.onOpenSplitPane(convId, tab);
            }
          });
        }
        if (mmInfo.active) {
          addSep();
          addItem({ label: "Move to Monitor 1" }, () => {
            if (typeof callbacks.onMoveToMonitor === "function") callbacks.onMoveToMonitor(convId, 1);
            else if (typeof callbacks.moveToMonitor === "function") callbacks.moveToMonitor(convId, "primary");
          });
          addItem({ label: "Move to Monitor 2" }, () => {
            if (typeof callbacks.onMoveToMonitor === "function") callbacks.onMoveToMonitor(convId, 2);
            else if (typeof callbacks.moveToMonitor === "function") callbacks.moveToMonitor(convId, "secondary");
          });
        }
        if (orderedPinnedIds.length >= 2) {
          addSep();
          addBulkPinnedItems();
        }
        addItem(
          {
            label: "Move Active Session First on Type",
            type: "checkbox",
            checked: Boolean(state.moveToFrontOnType),
          },
          () => commitState({ ...state, moveToFrontOnType: !state.moveToFrontOnType })
        );
        const groupEntries = Object.values(state.groups);
        const groupSub = [];
        for (const group of groupEntries) {
          const gid = `ctx-${++seq}`;
          groupSub.push({ id: gid, label: group.name, type: "checkbox", checked: currentGroupId === group.id });
          actions.set(gid, () => commitState(assignTabToGroup(state, convId, group.id)));
        }
        if (currentGroupId) {
          const ugId = `ctx-${++seq}`;
          groupSub.push({ id: ugId, label: "Ungroup" });
          actions.set(ugId, () => commitState(assignTabToGroup(state, convId, null)));
        }
        if (groupSub.length > 0) groupSub.push({ type: "separator" });
        const ngId = `ctx-${++seq}`;
        groupSub.push({ id: ngId, label: "New Folder Group..." });
        actions.set(ngId, () => {
          const name = typeof window.prompt === "function" ? window.prompt("Folder group name") : "";
          const trimmed = String(name || "").trim();
          if (!trimmed) return;
          const res = createOrUpdateFolderGroup(state, { name: trimmed, color: "blue" });
          if (res?.groupId) {
            commitState(assignTabToGroup(res.state, convId, res.groupId));
          }
        });
        addSep();
        items.push({ label: "Folder Groups", submenu: groupSub });
        addSep();
        addItem({ label: "Delete" }, () => {
          const ok = typeof window.confirm === "function" ? window.confirm("Delete this conversation?") : true;
          if (ok) deleteConversation(convId);
        });
      } else if (kind === "group" && target.groupId && state.groups[target.groupId]) {
        const group = state.groups[target.groupId];
        addItem({ label: group.collapsed ? "Expand" : "Collapse" }, () =>
          commitState(toggleGroupCollapsed(state, group.id))
        );
        const colorSub = [];
        for (const c of GROUP_COLORS) {
          const cid = `ctx-${++seq}`;
          colorSub.push({ id: cid, label: c.id, type: "radio", checked: c.id === group.color });
          actions.set(cid, () => {
            const res = createOrUpdateFolderGroup(state, { id: group.id, color: c.id });
            commitState(res.state);
          });
        }
        items.push({ label: "Color", submenu: colorSub });
        addItem({ label: "Rename Group" }, () => {
          const name = typeof window.prompt === "function" ? window.prompt("Group name", group.name) : "";
          const trimmed = String(name || "").trim();
          if (!trimmed) return;
          const res = createOrUpdateFolderGroup(state, { id: group.id, name: trimmed });
          commitState(res.state);
        });
        addItem({ label: "Ungroup All" }, () => commitState(deleteFolderGroup(state, group.id)));
      } else {
        addItem({ label: "Show Browser Tabs", type: "checkbox", checked: Boolean(state.tabBarEnabled) }, () => {
          const nextEnabled = !state.tabBarEnabled;
          commitState({ ...state, tabBarEnabled: nextEnabled });
          if (nextEnabled) maybeFetchConversations(lastRenderedTabs, true);
        });
        addItem(
          { label: "Tabs on Top", type: "checkbox", checked: Boolean(state.tabBarEnabled) && state.tabBarPosition === "top" },
          () => {
            commitState({ ...state, tabBarEnabled: true, tabBarPosition: "top", position: "top" });
            maybeFetchConversations(lastRenderedTabs, true);
          }
        );
        addItem(
          { label: "Tabs on Bottom", type: "checkbox", checked: Boolean(state.tabBarEnabled) && state.tabBarPosition === "bottom" },
          () => {
            commitState({ ...state, tabBarEnabled: true, tabBarPosition: "bottom", position: "bottom" });
            maybeFetchConversations(lastRenderedTabs, true);
          }
        );
        addSep();
        addItem({ label: "Show Sidebar", type: "checkbox", checked: Boolean(state.sidebarVisible) }, () =>
          commitState({ ...state, sidebarVisible: !state.sidebarVisible })
        );
        addItem(
          { label: "Sidebar Left", type: "checkbox", checked: Boolean(state.sidebarVisible) && state.sidebarPosition === "left" },
          () => commitState({ ...state, sidebarVisible: true, sidebarPosition: "left" })
        );
        addItem(
          { label: "Sidebar Right", type: "checkbox", checked: Boolean(state.sidebarVisible) && state.sidebarPosition === "right" },
          () => commitState({ ...state, sidebarVisible: true, sidebarPosition: "right" })
        );
        addSep();
        addBulkPinnedItems();
        addItem(
          {
            label: "Move Active Session First on Type",
            type: "checkbox",
            checked: Boolean(state.moveToFrontOnType),
          },
          () => commitState({ ...state, moveToFrontOnType: !state.moveToFrontOnType })
        );
        addItem({ label: "Multi-Monitor Bridge", type: "checkbox", checked: mmInfo.active }, () => {
          if (typeof callbacks.toggleMultiMonitor === "function") callbacks.toggleMultiMonitor();
        });
        addItem({ label: "Multi-Monitor Settings" }, () => {
          if (typeof callbacks.openMultiMonitorSettings === "function") callbacks.openMultiMonitorSettings();
        });
      }

      try {
        void Promise.resolve(invokeNativeMenu(items))
          .then((res) => {
            const clickedId = res && typeof res.clickedId === "string" ? res.clickedId : "";
            if (clickedId && actions.has(clickedId)) {
              actions.get(clickedId)();
            }
          })
          .catch(() => {});
        return true;
      } catch (_err) {
        return false;
      }
    }

    function openContextMenu(eventOrPoint, targetInfo) {
      closeContextMenu();
      const target = isPlainObject(targetInfo) ? targetInfo : { kind: "bar" };
      const kind = target.kind === "tab" || target.kind === "group" ? target.kind : "bar";
      const x = Number(eventOrPoint?.clientX ?? eventOrPoint?.x ?? 24);
      const y = Number(eventOrPoint?.clientY ?? eventOrPoint?.y ?? 24);
      const mmInfo = getEffectiveMultiMonitor();
      const orderedPinnedIds = getOrderedPinnedIds();

      if (openNativeContextMenu(target, { kind, mmInfo, orderedPinnedIds })) {
        return null;
      }

      const el = document.createElement("div");
      el.id = CONTEXT_MENU_ID;
      el.className = "agy-ctx-menu agy-overlay surface-glass";
      el.setAttribute("role", "menu");
      el.dataset.kind = kind;

      if (kind === "tab" && target.convId) {
        const convId = normalizeId(target.convId);
        const tab = target.tab || { id: convId };
        const currentGroupId = state.tabGroupMap[convId] || "";
        const ctxSplitIds = getOpenSplitIds();
        const ctxInSplitView = ctxSplitIds.length > 1 && ctxSplitIds.includes(convId);

        if (ctxInSplitView) {
          el.appendChild(
            createMenuItem("Unsplit to Only This Tab", {
              iconSvg: CTX_ICONS.unsplit,
              onClick: () => {
                if (typeof callbacks.onFocusOnlyTab === "function") {
                  callbacks.onFocusOnlyTab(convId, tab);
                } else {
                  navigateFallback(`/c/${encodeURIComponent(convId)}`);
                }
                closeContextMenu();
              },
            })
          );
          el.appendChild(
            createMenuItem("Unsplit", {
              iconSvg: CTX_ICONS.unsplit,
              onClick: () => {
                handleRemoveFromSplitView(tab);
                closeContextMenu();
              },
            })
          );
          el.appendChild(createMenuDivider());
        }

        el.appendChild(
          createMenuItem("Rename", {
            iconSvg: CTX_ICONS.rename,
            onClick: () => {
              closeContextMenu();
              startInlineTabRename(convId, tab.title || "");
            },
          })
        );
        el.appendChild(
          createMenuItem("Unpin", {
            iconSvg: CTX_ICONS.unpin,
            onClick: () => {
              unpinConversation(convId);
              closeContextMenu();
            },
          })
        );
        el.appendChild(
          createMenuItem("Archive", {
            iconSvg: CTX_ICONS.archive,
            onClick: () => {
              archiveConversation(convId);
              closeContextMenu();
            },
          })
        );

        if (!ctxInSplitView) {
          el.appendChild(
            createMenuItem("Open in Split Pane", {
              iconSvg: CTX_ICONS.split,
              onClick: () => {
                if (typeof callbacks.onOpenSplitPane === "function") {
                  callbacks.onOpenSplitPane(convId, tab);
                }
                closeContextMenu();
              },
            })
          );
        }

        if (mmInfo.active) {
          el.appendChild(createMenuDivider());
          el.appendChild(
            createMenuItem("Move to Monitor 1", {
              iconSvg: CTX_ICONS.monitor,
              onClick: () => {
                if (typeof callbacks.onMoveToMonitor === "function") {
                  callbacks.onMoveToMonitor(convId, 1);
                } else if (typeof callbacks.moveToMonitor === "function") {
                  callbacks.moveToMonitor(convId, "primary");
                }
                closeContextMenu();
              },
            })
          );
          el.appendChild(
            createMenuItem("Move to Monitor 2", {
              iconSvg: CTX_ICONS.monitor,
              onClick: () => {
                if (typeof callbacks.onMoveToMonitor === "function") {
                  callbacks.onMoveToMonitor(convId, 2);
                } else if (typeof callbacks.moveToMonitor === "function") {
                  callbacks.moveToMonitor(convId, "secondary");
                }
                closeContextMenu();
              },
            })
          );
        }

        el.appendChild(createMenuDivider());
        appendPinnedBulkActions(el, orderedPinnedIds);
        el.appendChild(
          createMenuItem("Move Active Session First on Type", {
            checked: Boolean(state.moveToFrontOnType),
            onClick: () => {
              commitState({ ...state, moveToFrontOnType: !state.moveToFrontOnType });
              closeContextMenu();
            },
          })
        );

        el.appendChild(createMenuDivider());
        for (const group of Object.values(state.groups)) {
          el.appendChild(
            createMenuItem(group.name, {
              dotHex: getGroupColorHex(group.color),
              checked: currentGroupId === group.id,
              onClick: () => {
                commitState(assignTabToGroup(state, convId, group.id));
                closeContextMenu();
              },
            })
          );
        }
        if (currentGroupId) {
          el.appendChild(
            createMenuItem("Ungroup", {
              iconSvg: CTX_ICONS.close,
              onClick: () => {
                commitState(assignTabToGroup(state, convId, null));
                closeContextMenu();
              },
            })
          );
        }

        const newGroupBtn = createMenuItem("New Folder Group...", {
          iconSvg: CTX_ICONS.folder,
          onClick: () => {
            const formSlot = el.querySelector(".agy-ctx-inline-slot");
            if (formSlot) {
              formSlot.textContent = "";
              const { wrap, input } = buildInlineGroupForm({
                mode: "create",
                convId,
                onDone: () => closeContextMenu(),
              });
              formSlot.appendChild(wrap);
              positionMenuInViewport(el, x, y);
              input.focus();
            }
          },
        });
        el.appendChild(newGroupBtn);

        const inlineSlot = document.createElement("div");
        inlineSlot.className = "agy-ctx-inline-slot";
        el.appendChild(inlineSlot);

        el.appendChild(createMenuDivider());
        let confirmDelete = false;
        const deleteBtn = createMenuItem("Delete", {
          iconSvg: CTX_ICONS.delete,
          danger: true,
          onClick: () => {
            if (!confirmDelete) {
              confirmDelete = true;
              const textNode = deleteBtn.querySelector(".agy-ctx-text");
              if (textNode) textNode.textContent = "Confirm Delete?";
              return;
            }
            deleteConversation(convId);
            closeContextMenu();
          },
        });
        el.appendChild(deleteBtn);
      } else if (kind === "group" && target.groupId && state.groups[target.groupId]) {
        const group = state.groups[target.groupId];
        el.appendChild(createMenuSectionLabel(`Group: ${group.name}`));
        el.appendChild(
          createMenuItem(group.collapsed ? "Expand" : "Collapse", {
            onClick: () => {
              commitState(toggleGroupCollapsed(state, group.id));
              closeContextMenu();
            },
          })
        );

        const swatchRow = document.createElement("div");
        swatchRow.className = "agy-ctx-swatches";
        for (const c of GROUP_COLORS) {
          const sw = document.createElement("button");
          sw.type = "button";
          sw.className = "agy-ctx-swatch";
          sw.style.backgroundColor = c.hex;
          sw.dataset.color = c.id;
          sw.dataset.active = c.id === group.color ? "1" : "0";
          sw.title = c.id;
          sw.setAttribute("aria-label", `Color ${c.id}`);
          sw.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const res = createOrUpdateFolderGroup(state, { id: group.id, color: c.id });
            commitState(res.state);
            closeContextMenu();
          });
          swatchRow.appendChild(sw);
        }
        el.appendChild(swatchRow);

        const inlineSlot = document.createElement("div");
        inlineSlot.className = "agy-ctx-inline-slot";

        el.appendChild(
          createMenuItem("Rename Group", {
            onClick: () => {
              inlineSlot.textContent = "";
              const { wrap, input } = buildInlineGroupForm({
                mode: "rename",
                group,
                onDone: () => closeContextMenu(),
              });
              inlineSlot.appendChild(wrap);
              positionMenuInViewport(el, x, y);
              input.focus();
              input.select?.();
            },
          })
        );
        el.appendChild(inlineSlot);

        el.appendChild(
          createMenuItem("Ungroup All", {
            onClick: () => {
              commitState(deleteFolderGroup(state, group.id));
              closeContextMenu();
            },
          })
        );
      }

      if (kind === "bar") {
      el.appendChild(
        createMenuItem("Show Browser Tabs", {
          checked: Boolean(state.tabBarEnabled),
          onClick: () => {
            const nextEnabled = !state.tabBarEnabled;
            commitState({ ...state, tabBarEnabled: nextEnabled });
            if (nextEnabled) maybeFetchConversations(lastRenderedTabs, true);
            closeContextMenu();
          },
        })
      );
      el.appendChild(
        createMenuItem("Tabs on Top", {
          checked: Boolean(state.tabBarEnabled) && state.tabBarPosition === "top",
          onClick: () => {
            commitState({ ...state, tabBarEnabled: true, tabBarPosition: "top", position: "top" });
            maybeFetchConversations(lastRenderedTabs, true);
            closeContextMenu();
          },
        })
      );
      el.appendChild(
        createMenuItem("Tabs on Bottom", {
          checked: Boolean(state.tabBarEnabled) && state.tabBarPosition === "bottom",
          onClick: () => {
            commitState({ ...state, tabBarEnabled: true, tabBarPosition: "bottom", position: "bottom" });
            maybeFetchConversations(lastRenderedTabs, true);
            closeContextMenu();
          },
        })
      );

      el.appendChild(createMenuDivider());
      el.appendChild(
        createMenuItem("Show Sidebar", {
          checked: Boolean(state.sidebarVisible),
          onClick: () => {
            commitState({ ...state, sidebarVisible: !state.sidebarVisible });
            closeContextMenu();
          },
        })
      );
      el.appendChild(
        createMenuItem("Sidebar Left", {
          checked: Boolean(state.sidebarVisible) && state.sidebarPosition === "left",
          onClick: () => {
            commitState({ ...state, sidebarVisible: true, sidebarPosition: "left" });
            closeContextMenu();
          },
        })
      );
      el.appendChild(
        createMenuItem("Sidebar Right", {
          checked: Boolean(state.sidebarVisible) && state.sidebarPosition === "right",
          onClick: () => {
            commitState({ ...state, sidebarVisible: true, sidebarPosition: "right" });
            closeContextMenu();
          },
        })
      );

      el.appendChild(createMenuDivider());
      appendPinnedBulkActions(el, orderedPinnedIds);
      el.appendChild(
        createMenuItem("Move Active Session First on Type", {
          checked: Boolean(state.moveToFrontOnType),
          onClick: () => {
            commitState({ ...state, moveToFrontOnType: !state.moveToFrontOnType });
            closeContextMenu();
          },
        })
      );
      el.appendChild(
        createMenuItem("Multi-Monitor Bridge", {
          checked: mmInfo.active,
          onClick: () => {
            if (typeof callbacks.toggleMultiMonitor === "function") {
              callbacks.toggleMultiMonitor();
            }
            closeContextMenu();
          },
        })
      );
        el.appendChild(
          createMenuItem("Multi-Monitor Settings", {
            onClick: () => {
              if (typeof callbacks.openMultiMonitorSettings === "function") {
                callbacks.openMultiMonitorSettings();
              }
              closeContextMenu();
            },
          })
        );
      }

      (document.body || document.documentElement).appendChild(el);
      menuEl = el;
      positionMenuInViewport(el, x, y);
      return el;
    }

    function onDocumentContextMenu(ev) {
      if (!mounted) return;
      if (menuEl && !menuEl.contains(ev.target)) {
        closeContextMenu();
      }
      if (isIgnoredContextTarget(ev.target)) return;
      const target = resolveContextTarget(ev.target);
      if (!target) return;
      ev.preventDefault();
      ev.stopPropagation();
      openContextMenu(ev, target);
    }

    function onDocumentPointerDown(ev) {
      if (!menuEl) return;
      if (menuEl.contains(ev.target)) return;
      closeContextMenu();
    }

    function onDocumentMenuClick(ev) {
      if (!menuEl) return;
      if (menuEl.contains(ev.target)) return;
      closeContextMenu();
    }

    function onDocumentWheel(ev) {
      if (!menuEl) return;
      if (menuEl.contains(ev.target)) return;
      closeContextMenu();
    }

    function onDocumentScroll(ev) {
      if (!menuEl) return;
      if (menuEl.contains(ev.target)) return;
      closeContextMenu();
    }

    function isEditableKeyTarget(node) {
      let cur = node;
      while (cur && typeof cur === "object") {
        const tag = String(cur.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
        if (cur.isContentEditable === true) return true;
        const ce = typeof cur.getAttribute === "function" ? cur.getAttribute("contenteditable") : null;
        if (ce !== null && String(ce).toLowerCase() !== "false") return true;
        const role = typeof cur.getAttribute === "function" ? cur.getAttribute("role") : null;
        if (role && String(role).toLowerCase() === "textbox") return true;
        cur = cur.parentNode || cur.parentElement || null;
      }
      return false;
    }

    function isVisibleDialogNode(el) {
      if (!el || typeof el !== "object") return false;
      if (el.hidden === true) return false;
      const ariaHidden = typeof el.getAttribute === "function" ? el.getAttribute("aria-hidden") : null;
      if (ariaHidden === "true") return false;
      const display = el.style?.display || el.style?.getPropertyValue?.("display") || "";
      const visibility = el.style?.visibility || el.style?.getPropertyValue?.("visibility") || "";
      if (display === "none" || visibility === "hidden") return false;
      return true;
    }

    function hasOpenModalDialog() {
      if (typeof document?.querySelectorAll !== "function") return false;
      const selectors = ['[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]', "dialog[open]"];
      for (let s = 0; s < selectors.length; s += 1) {
        let nodes;
        try {
          nodes = document.querySelectorAll(selectors[s]);
        } catch (_err) {
          continue;
        }
        if (!nodes) continue;
        for (let i = 0; i < nodes.length; i += 1) {
          if (isVisibleDialogNode(nodes[i])) return true;
        }
      }
      return false;
    }

    function findActiveTabForRename() {
      if (Array.isArray(lastRenderedTabs)) {
        for (let i = 0; i < lastRenderedTabs.length; i += 1) {
          const tab = lastRenderedTabs[i];
          if (!tab || !tab.active) continue;
          const id = normalizeId(tab.id);
          if (id) return { id, title: tab.title || "" };
        }
      }
      for (const [id, entry] of tabRefsById.entries()) {
        const el = entry?.el;
        if (!el) continue;
        const isActive =
          el.dataset?.active === "1" ||
          (typeof el.getAttribute === "function" &&
            (el.getAttribute("data-active") === "1" || el.getAttribute("aria-selected") === "true"));
        if (isActive) {
          const titleEl = el.querySelector?.(".agy-tab-title");
          return { id, title: String(titleEl?.textContent || "").trim() };
        }
      }
      return null;
    }

    function isChatComposerTarget(node) {
      if (!node || typeof node !== "object") return false;
      const excludedSel =
        `#${CONTEXT_MENU_ID}, [role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="navigation"], aside`;
      if (rootEl && typeof rootEl.contains === "function" && rootEl.contains(node)) return false;
      if (typeof node.closest === "function" && node.closest(excludedSel)) return false;

      const tag = String(node.tagName || "").toUpperCase();
      if (tag === "INPUT") {
        const inputType = String(node.type || node.getAttribute?.("type") || "text").toLowerCase();
        if (inputType === "search" || inputType === "checkbox" || inputType === "radio" || inputType === "hidden") {
          return false;
        }
      }
      const isEditable =
        tag === "TEXTAREA" ||
        node.isContentEditable === true ||
        (typeof node.getAttribute === "function" &&
          node.getAttribute("contenteditable") !== null &&
          String(node.getAttribute("contenteditable")).toLowerCase() !== "false") ||
        (typeof node.getAttribute === "function" &&
          String(node.getAttribute("role") || "").toLowerCase() === "textbox");
      if (!isEditable) {
        if (typeof node.closest !== "function") return false;
        return Boolean(
          node.closest(
            '.surface-composer, .surface-composer-card, [data-testid*="composer" i], [data-testid*="chat-input" i], [data-testid*="prompt" i]'
          )
        );
      }
      return true;
    }

    function findLilXanId(orderedPinned = []) {
      if (Array.isArray(lastRenderedTabs)) {
        for (const tab of lastRenderedTabs) {
          if (isLilXanTab(tab)) {
            const id = normalizeId(tab.id);
            if (id) return id;
          }
        }
      }
      for (const pid of orderedPinned) {
        if (normalizeId(pid).toLowerCase() === LIL_XAN_CONV_ID) return normalizeId(pid);
      }
      return "";
    }

    function promoteSessionToFront(convId) {
      const id = normalizeId(convId);
      if (!id) return false;
      let changed = false;
      const orderedPinned = getOrderedPinnedIds();
      const lilXanId = findLilXanId(orderedPinned);

      const buildFront = (list) => {
        const rest = list.filter((x) => x !== id && (!lilXanId || x !== lilXanId));
        if (lilXanId && lilXanId !== id) return [lilXanId, id, ...rest];
        return [id, ...rest];
      };

      const baseTabOrder = uniqueStringList([...(state.tabOrder || []), ...orderedPinned]);
      const nextTabOrder = buildFront(baseTabOrder);
      if (
        nextTabOrder.length !== baseTabOrder.length ||
        nextTabOrder.some((v, idx) => v !== baseTabOrder[idx])
      ) {
        commitState({ ...state, tabOrder: nextTabOrder });
        changed = true;
      }

      const baseSidebarOrder = uniqueStringList([...loadSidebarOrder(), ...orderedPinned]);
      const nextSidebarOrder = buildFront(baseSidebarOrder);
      if (
        nextSidebarOrder.length !== baseSidebarOrder.length ||
        nextSidebarOrder.some((v, idx) => v !== baseSidebarOrder[idx])
      ) {
        saveSidebarOrder(nextSidebarOrder);
        applySidebarOrderToRows(nextSidebarOrder);
        changed = true;
      }

      return changed;
    }

    function onDocumentComposerInput(ev) {
      if (!mounted || !state.moveToFrontOnType) return;
      if (!isChatComposerTarget(ev?.target)) return;
      let convId = findActiveTabForRename()?.id || "";
      if (!convId) {
        const match = String(window.location?.pathname || "").match(/\/c\/([^/?#]+)/);
        if (match && match[1]) {
          try {
            convId = normalizeId(decodeURIComponent(match[1]));
          } catch (_err) {
            convId = normalizeId(match[1]);
          }
        }
      }
      if (!convId) return;
      promoteSessionToFront(convId);
    }

    function onDocumentMiddleClickGuard(ev) {
      if (!ev || ev.button !== 1) return;
      const target = ev.target;
      if (!target || typeof target.closest !== "function") return;
      if (!target.closest(`#${ROOT_ID} .agy-tab`)) return;
      if (target.closest("input, textarea")) return;
      middleClickPasteBlockUntil = Date.now() + MIDDLE_CLICK_PASTE_GUARD_MS;
      ev.preventDefault();
    }

    function onDocumentPaste(ev) {
      if (Date.now() >= middleClickPasteBlockUntil) return;
      if (ev?.target?.closest?.(".agy-tab-rename-input")) return;
      ev.preventDefault();
      ev.stopPropagation();
    }

    function onDocumentKeyDown(ev) {
      if (
        ev &&
        (((ev.ctrlKey || ev.metaKey) && String(ev.key || "").toLowerCase() === "v") ||
          (ev.shiftKey && ev.key === "Insert"))
      ) {
        middleClickPasteBlockUntil = 0;
      }
      if (menuEl) {
        if (document.activeElement?.tagName === "INPUT") return;
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeContextMenu();
          return;
        }
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Home" || ev.key === "End") {
          const items = Array.from(menuEl.querySelectorAll('[role="menuitem"]:not([disabled])'));
          if (items.length === 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          const curIdx = items.indexOf(document.activeElement);
          let nextIdx = 0;
          if (ev.key === "Home") nextIdx = 0;
          else if (ev.key === "End") nextIdx = items.length - 1;
          else if (ev.key === "ArrowDown") nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
          else nextIdx = curIdx < 0 ? items.length - 1 : (curIdx - 1 + items.length) % items.length;
          items[nextIdx]?.focus?.();
        }
        return;
      }

      if (
        !ev ||
        ev.key !== "F2" ||
        ev.ctrlKey ||
        ev.metaKey ||
        ev.altKey ||
        ev.shiftKey ||
        ev.repeat
      ) {
        return;
      }
      if (!mounted || !state.tabBarEnabled || !rootEl || inlineRenameConvId) return;
      if (isEditableKeyTarget(ev.target) || isEditableKeyTarget(document.activeElement)) return;
      if (hasOpenModalDialog()) return;

      const activeTab = findActiveTabForRename();
      if (!activeTab) return;
      if (startInlineTabRename(activeTab.id, activeTab.title)) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
      }
    }

    function onWindowBlur() {
      if (menuEl) closeContextMenu();
      removeSplitDropOverlay();
      clearDropIndicators();
      clearSidebarDropIndicators();
      if (typeof activePtrDragAbort === "function") {
        const abort = activePtrDragAbort;
        activePtrDragAbort = null;
        try { abort(); } catch {}
      }
      if (tabDragActive) {
        tabDragActive = false;
        scheduleImmediateRender();
      }
    }

    function scheduleRefresh() {
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (mounted) scheduleImmediateRender();
      }, 320);
    }

    function scheduleImmediateRender() {
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      if (immediateRenderHandle !== null) return;
      const run = () => {
        immediateRenderHandle = null;
        immediateRenderIsRaf = false;
        if (mounted) render();
      };
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        immediateRenderIsRaf = true;
        immediateRenderHandle = window.requestAnimationFrame(run);
      } else {
        immediateRenderIsRaf = false;
        immediateRenderHandle = setTimeout(run, 0);
      }
    }

    function pointInRect(px, py, rect) {
      if (!rect || !Number.isFinite(px) || !Number.isFinite(py)) return false;
      const x = Number(rect.x);
      const y = Number(rect.y);
      const w = Number(rect.width);
      const h = Number(rect.height);
      if (!Number.isFinite(x) || !Number.isFinite(y) || w <= 0 || h <= 0) return false;
      return px >= x && px < x + w && py >= y && py < y + h;
    }

    function detectCrossMonitorTarget(ev) {
      if (!ev) return null;
      const mmInfo = getEffectiveMultiMonitor();
      if (!mmInfo.active) return null;
      const myRole = mmInfo.windowRole === "secondary" ? "secondary" : "primary";
      const otherRole = myRole === "secondary" ? "primary" : "secondary";
      const sx = Number(ev.screenX);
      const sy = Number(ev.screenY);
      const bounds = mmInfo.bounds;
      const myBounds = bounds && isPlainObject(bounds[myRole]) ? bounds[myRole] : null;
      const otherBounds = bounds && isPlainObject(bounds[otherRole]) ? bounds[otherRole] : null;
      const sameBounds = Boolean(
        myBounds &&
          otherBounds &&
          Number(myBounds.x) === Number(otherBounds.x) &&
          Number(myBounds.y) === Number(otherBounds.y) &&
          Number(myBounds.width) === Number(otherBounds.width) &&
          Number(myBounds.height) === Number(otherBounds.height)
      );
      if (sameBounds) return null;

      const pointerInMyBounds = myBounds ? pointInRect(sx, sy, myBounds) : false;
      if (otherBounds && !pointerInMyBounds && pointInRect(sx, sy, otherBounds)) {
        return {
          targetSide: otherRole,
          monitorNum: otherRole === "secondary" ? 2 : 1,
        };
      }

      if (typeof window !== "undefined") {
        const vw = Number(window.innerWidth) || 1280;
        const vh = Number(window.innerHeight) || 720;
        const cx = Number(ev.clientX);
        const cy = Number(ev.clientY);
        const otherIsLeft =
          myBounds && otherBounds
            ? Number(otherBounds.x) + Number(otherBounds.width) <= Number(myBounds.x) + 16
            : myRole === "secondary" && !mmInfo.swapMonitors;
        const otherIsRight =
          myBounds && otherBounds
            ? Number(otherBounds.x) >= Number(myBounds.x) + Number(myBounds.width) - 16
            : myRole === "primary" && !mmInfo.swapMonitors;
        const otherIsAbove =
          myBounds && otherBounds
            ? Number(otherBounds.y) + Number(otherBounds.height) <= Number(myBounds.y) + 16
            : false;
        const otherIsBelow =
          myBounds && otherBounds
            ? Number(otherBounds.y) >= Number(myBounds.y) + Number(myBounds.height) - 16
            : false;
        if (
          (otherIsLeft && cx < -24) ||
          (otherIsRight && cx > vw + 24) ||
          (otherIsAbove && cy < -24) ||
          (otherIsBelow && cy > vh + 24)
        ) {
          return {
            targetSide: otherRole,
            monitorNum: otherRole === "secondary" ? 2 : 1,
          };
        }
      }
      return null;
    }

    function onStorageChange(ev) {
      if (!ev || typeof ev.newValue !== "string" || !ev.newValue) {
        return;
      }
      if (ev.key === STORAGE_KEY) {
        try {
          const next = sanitizeTabStripState(JSON.parse(ev.newValue));
          commitState(next, { persist: false, notify: true });
        } catch (_err) {
          // Ignore malformed cross-window storage updates.
        }
        return;
      }
      if (ev.key === MM_SPAN_STATE_KEY) {
        const nextSpan = loadMmSpanState();
        if (nextSpan) {
          syncedMmSpan = nextSpan;
          if (mounted) render();
        }
        return;
      }
      if (ev.key === DRAG_STATE_KEY) {
        try {
          remoteDragState = ev.newValue ? JSON.parse(ev.newValue) : null;
        } catch (_err) {
          remoteDragState = null;
        }
        if (!remoteDragState) removeSplitDropOverlay();
        return;
      }
      if (ev.key === MM_SHARED_TABS_KEY) {
        const nextShared = loadSharedTabs();
        if (nextShared) {
          sharedTabsSnapshot = nextShared;
          if (mounted) render();
        }
      }
    }

    function isInsideNativeSidebar(target) {
      if (!target || typeof target.closest !== "function") return false;
      try {
        return Boolean(
          target.closest(
            '[role="navigation"][aria-label="Sidebar"], [data-agy-native-sidebar-wrap="1"], [data-sidebar-section-id], [data-sidebar-row-id]'
          )
        );
      } catch (_err) {
        return false;
      }
    }

    function onLocationChange() {
      if (menuEl) closeContextMenu();
      const nextPath = String(window.location?.pathname || "");
      if (nextPath !== lastPathname) {
        lastPathname = nextPath;
        let matchedExisting = false;
        const routeIds = parseConvIdsFromPathname(nextPath);
        if (routeIds.length > 0) {
          matchedExisting = applyActiveTabOptimistic(routeIds);
        } else {
          const m = `${nextPath}${window.location?.search || ""}${window.location?.hash || ""}`.match(
            /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
          );
          if (m) matchedExisting = applyActiveTabOptimistic(m[0].toLowerCase());
        }
        // When the clicked tab is already in the strip, defer full render so React's mount frame stays unblocked.
        if (matchedExisting) {
          scheduleRefresh();
        } else {
          scheduleImmediateRender();
        }
      }
    }

    function computeSplitDropZone(ev) {
      const vw = Number(window.innerWidth) || 1280;
      const x = Number(ev?.clientX);
      if (!Number.isFinite(x)) return "center";
      if (x < vw * 0.35) return "left";
      if (x > vw * 0.65) return "right";
      return "center";
    }

    function updateSplitDropOverlay(zone) {
      const parent = document.body || document.documentElement;
      if (!parent) return;
      if (!splitDropOverlayEl) {
        splitDropOverlayEl = document.createElement("div");
        splitDropOverlayEl.id = "agy-split-drop-overlay";
        splitDropOverlayEl.className = "agy-split-drop-overlay";
        const pill = document.createElement("div");
        pill.className = "agy-split-drop-pill";
        splitDropOverlayEl.appendChild(pill);
        parent.appendChild(splitDropOverlayEl);
      }
      if (lastSplitDropZone !== zone) {
        lastSplitDropZone = zone;
        splitDropOverlayEl.dataset.zone = zone;
        const pill = splitDropOverlayEl.firstChild;
        if (pill) {
          pill.textContent =
            zone === "monitor-2"
              ? "Move to Monitor 2"
              : zone === "monitor-1"
                ? "Move to Monitor 1"
                : zone === "left"
                  ? "Split Left"
                  : zone === "right"
                    ? "Split Right"
                    : "Open in Split";
        }
      }
    }

    function removeSplitDropOverlay() {
      if (splitDropOverlayEl && splitDropOverlayEl.parentNode) {
        splitDropOverlayEl.parentNode.removeChild(splitDropOverlayEl);
      }
      splitDropOverlayEl = null;
      lastSplitDropZone = "";
    }

    function onDocumentDragOver(ev) {
      if (tabDragActive) return;
      const draggedId = readDraggedConvId(ev);
      if (!draggedId) return;
      if ((rootEl && rootEl.contains(ev.target)) || isInsideNativeSidebar(ev.target)) {
        removeSplitDropOverlay();
        return;
      }
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      updateSplitDropOverlay(computeSplitDropZone(ev));
    }

    function stopHtml5AutoScroll() {
      if (html5AutoScrollRaf !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(html5AutoScrollRaf);
      }
      html5AutoScrollRaf = null;
      html5AutoScrollSpeed = 0;
      html5AutoScrollEl = null;
    }

    function updateHtml5AutoScroll(scrollEl, clientPos, vertical) {
      if (!scrollEl || typeof scrollEl.getBoundingClientRect !== "function") {
        stopHtml5AutoScroll();
        return;
      }
      const maxScroll = vertical
        ? Math.max(0, (Number(scrollEl.scrollHeight) || 0) - (Number(scrollEl.clientHeight) || 0))
        : Math.max(0, (Number(scrollEl.scrollWidth) || 0) - (Number(scrollEl.clientWidth) || 0));
      if (maxScroll <= 0) {
        stopHtml5AutoScroll();
        return;
      }
      const rect = scrollEl.getBoundingClientRect();
      const rectStart = vertical ? rect.top : rect.left;
      const rectEnd = vertical ? rect.bottom : rect.right;
      const curScroll = vertical ? Number(scrollEl.scrollTop) || 0 : Number(scrollEl.scrollLeft) || 0;
      const speed = computeDragAutoScrollSpeed(clientPos, rectStart, rectEnd, curScroll, maxScroll);
      html5AutoScrollSpeed = speed;
      html5AutoScrollEl = scrollEl;
      html5AutoScrollVertical = Boolean(vertical);
      if (speed === 0) {
        stopHtml5AutoScroll();
        return;
      }
      if (html5AutoScrollRaf === null && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        const step = () => {
          const el = html5AutoScrollEl;
          if (!el || html5AutoScrollSpeed === 0) {
            html5AutoScrollRaf = null;
            return;
          }
          const isVert = html5AutoScrollVertical;
          const limit = isVert
            ? Math.max(0, (Number(el.scrollHeight) || 0) - (Number(el.clientHeight) || 0))
            : Math.max(0, (Number(el.scrollWidth) || 0) - (Number(el.clientWidth) || 0));
          const prev = isVert ? Number(el.scrollTop) || 0 : Number(el.scrollLeft) || 0;
          const next = Math.max(0, Math.min(limit, prev + html5AutoScrollSpeed));
          if (next === prev) {
            stopHtml5AutoScroll();
            return;
          }
          if (isVert) {
            el.scrollTop = next;
            savedScrollTop = next;
          } else {
            el.scrollLeft = next;
            savedScrollLeft = next;
          }
          updateScrollIndicators();
          if ((html5AutoScrollSpeed < 0 && next <= 0) || (html5AutoScrollSpeed > 0 && next >= limit)) {
            stopHtml5AutoScroll();
            return;
          }
          html5AutoScrollRaf = window.requestAnimationFrame(step);
        };
        html5AutoScrollRaf = window.requestAnimationFrame(step);
      }
    }

    function onDocumentDrop(ev) {
      if (tabDragActive) return;
      stopHtml5AutoScroll();
      const draggedId = readDraggedConvId(ev);
      if (!draggedId) return;
      if ((rootEl && rootEl.contains(ev.target)) || isInsideNativeSidebar(ev.target)) {
        removeSplitDropOverlay();
        return;
      }
      ev.preventDefault();
      const zone = computeSplitDropZone(ev);
      removeSplitDropOverlay();
      clearDropIndicators();
      clearSidebarDropIndicators();
      dragState = null;
      clearCrossWindowDragState();
      if (typeof callbacks.onDropSplitPane === "function") {
        callbacks.onDropSplitPane(draggedId, zone);
      } else if (typeof callbacks.onOpenSplitPane === "function") {
        callbacks.onOpenSplitPane(draggedId);
      }
    }

    function onDocumentDragEnd() {
      if (tabDragActive) return;
      stopHtml5AutoScroll();
      removeSplitDropOverlay();
      clearDropIndicators();
      clearSidebarDropIndicators();
      dragState = null;
      clearCrossWindowDragState();
    }

    const ROUTE_CHANGE_EVENT = "agy:route-change";
    let unsubBodyChildList = null;
    let unsubBodyAttributes = null;

    function getOrInitDomBus() {
      if (typeof window !== "undefined" && window.__agyDomBus && typeof window.__agyDomBus.subscribeChildList === "function") {
        return window.__agyDomBus;
      }
      if (typeof window === "undefined") return null;
      const IGNORE_SELECTOR = "#agy-browser-tabstrip, #agy-account-menu, #agy-fx-bg-host";
      const isIgnoredNode = (node, extraSelector) => {
        if (!node || typeof node !== "object") return true;
        const el = node.nodeType === 1 ? node : node.parentElement || node.parentNode || null;
        if (!el || typeof el.closest !== "function") return false;
        try {
          if (el.closest(IGNORE_SELECTOR)) return true;
          if (extraSelector && el.closest(extraSelector)) return true;
        } catch {}
        return false;
      };
      const bus = {
        IGNORE_SELECTOR,
        ROUTE_CHANGE_EVENT,
        isIgnoredNode,
        emitRouteChange: (detail) => {
          if (typeof window.dispatchEvent !== "function") return false;
          const ev =
            typeof CustomEvent === "function"
              ? new CustomEvent(ROUTE_CHANGE_EVENT, { detail: detail ?? null })
              : { type: ROUTE_CHANGE_EVENT, detail: detail ?? null };
          window.dispatchEvent(ev);
          return ev;
        },
        onRouteChange: (handler) => {
          if (typeof handler !== "function") return () => {};
          window.addEventListener(ROUTE_CHANGE_EVENT, handler);
          return () => window.removeEventListener(ROUTE_CHANGE_EVENT, handler);
        },
        subscribeChildList: (cb, opts = {}) => {
          if (typeof cb !== "function" || typeof MutationObserver !== "function" || !document.body) return () => {};
          const mo = new MutationObserver((mutations) => {
            if (typeof document !== "undefined" && document.hidden) return;
            const added = [];
            for (const m of mutations) {
              if (m.type !== "childList" || !m.addedNodes) continue;
              for (let j = 0; j < m.addedNodes.length; j += 1) {
                const n = m.addedNodes[j];
                if (n && !isIgnoredNode(n, opts.ignoreSelector)) added.push(n);
              }
            }
            if (added.length > 0) cb(added);
          });
          mo.observe(document.body, { childList: true, subtree: true });
          return () => mo.disconnect();
        },
        subscribeAttributes: (cb, opts = {}) => {
          if (typeof cb !== "function" || typeof MutationObserver !== "function" || !document.body) return () => {};
          const mo = new MutationObserver((mutations) => {
            if (typeof document !== "undefined" && document.hidden) return;
            const matched = [];
            for (const m of mutations) {
              if (m.type !== "attributes") continue;
              if (isIgnoredNode(m.target, opts.ignoreSelector)) continue;
              matched.push(m);
            }
            if (matched.length > 0) cb(matched);
          });
          const obsOpts = { attributes: true, subtree: true };
          if (Array.isArray(opts.attributeFilter) && opts.attributeFilter.length > 0) {
            obsOpts.attributeFilter = opts.attributeFilter;
          }
          mo.observe(document.body, obsOpts);
          return () => mo.disconnect();
        },
      };
      window.__agyDomBus = bus;
      return bus;
    }

    function emitRouteChange(detail) {
      const bus = getOrInitDomBus();
      if (bus && typeof bus.emitRouteChange === "function") {
        return bus.emitRouteChange(detail);
      }
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        const ev =
          typeof CustomEvent === "function"
            ? new CustomEvent(ROUTE_CHANGE_EVENT, { detail: detail ?? null })
            : { type: ROUTE_CHANGE_EVENT, detail: detail ?? null };
        window.dispatchEvent(ev);
        return ev;
      }
      return false;
    }

    function isRelevantSidebarTarget(target) {
      if (!target) return false;
      if (
        (rootEl && rootEl.contains(target)) ||
        (menuEl && menuEl.contains(target)) ||
        (restorePillEl && restorePillEl.contains(target))
      ) {
        return false;
      }
      if (target?.closest?.(".prose, .markdown, article")) {
        return false;
      }
      if (lastRenderedTabs.length > 0 && !isInsideNativeSidebar(target)) {
        return false;
      }
      return true;
    }

    function ensureBodyObserver() {
      if (!document.body) return;
      if (unsubBodyChildList || unsubBodyAttributes || observer) return;
      const bus = getOrInitDomBus();
      const attrFilter = ["aria-current", "data-active", "data-running", "data-selected", "data-pinned"];
      if (bus && typeof bus.subscribeChildList === "function") {
        unsubBodyChildList = bus.subscribeChildList(
          (addedNodes) => {
            if (dataOverride && Array.isArray(dataOverride.tabs)) return;
            for (let i = 0; i < addedNodes.length; i += 1) {
              if (isRelevantSidebarTarget(addedNodes[i])) {
                sidebarDomVersion += 1;
                scheduleRefresh();
                return;
              }
            }
          },
          { ignoreSelector: ".prose, .markdown" }
        );
      }
      if (bus && typeof bus.subscribeAttributes === "function") {
        unsubBodyAttributes = bus.subscribeAttributes(
          (mutations) => {
            if (dataOverride && Array.isArray(dataOverride.tabs)) return;
            for (let i = 0; i < mutations.length; i += 1) {
              if (isRelevantSidebarTarget(mutations[i]?.target)) {
                sidebarDomVersion += 1;
                scheduleRefresh();
                return;
              }
            }
          },
          { ignoreSelector: ".prose, .markdown", attributeFilter: attrFilter }
        );
      } else if (typeof MutationObserver === "function") {
        observer = new MutationObserver((mutations) => {
          if (typeof document !== "undefined" && document.hidden) return;
          if (dataOverride && Array.isArray(dataOverride.tabs)) return;
          for (const m of mutations) {
            if (m.type !== "attributes") continue;
            if (isRelevantSidebarTarget(m.target)) {
              sidebarDomVersion += 1;
              scheduleRefresh();
              return;
            }
          }
        });
        observer.observe(document.body, {
          attributes: true,
          subtree: true,
          attributeFilter: attrFilter,
        });
      }
    }

    function bindListeners() {
      ensureBodyObserver();
      if (listenersBound) return;
      listenersBound = true;
      document.addEventListener("contextmenu", onDocumentContextMenu, true);
      document.addEventListener("click", onDocumentMenuClick, true);
      document.addEventListener("click", onDocumentSidebarClick, true);
      document.addEventListener("pointerdown", onDocumentPointerDown, true);
      document.addEventListener("mousedown", onDocumentPointerDown, true);
      document.addEventListener("wheel", onDocumentWheel, { capture: true, passive: true });
      document.addEventListener("scroll", onDocumentScroll, { capture: true, passive: true });
      document.addEventListener("pointerdown", onDocumentMiddleClickGuard, true);
      document.addEventListener("mousedown", onDocumentMiddleClickGuard, true);
      document.addEventListener("pointerup", onDocumentMiddleClickGuard, true);
      document.addEventListener("mouseup", onDocumentMiddleClickGuard, true);
      document.addEventListener("paste", onDocumentPaste, true);
      document.addEventListener("keydown", onDocumentKeyDown, true);
      document.addEventListener("input", onDocumentComposerInput, true);
      document.addEventListener("dragover", onDocumentDragOver, true);
      document.addEventListener("drop", onDocumentDrop, true);
      document.addEventListener("dragend", onDocumentDragEnd, true);
      window.addEventListener("blur", onWindowBlur);
      window.addEventListener("popstate", onLocationChange);
      window.addEventListener(ROUTE_CHANGE_EVENT, onLocationChange);
      window.addEventListener("resize", onWindowResize);
      window.addEventListener("storage", onStorageChange);
      window.addEventListener("agy:tabstrip-config-sync", onConfigTabStripSync);
      bindHoverPrefetchListener();
      lastPathname = String(window.location?.pathname || "");

      if (typeof BroadcastChannel === "function" && !mmSyncChannel) {
        try {
          mmSyncChannel = new BroadcastChannel(MM_SYNC_CHANNEL_NAME);
          mmSyncChannel.onmessage = (ev) => {
            const msg = ev?.data;
            if (!isPlainObject(msg)) return;
            if (msg.type === "mm-span" && isPlainObject(msg.payload)) {
              syncedMmSpan = msg.payload;
              if (mounted) render();
            } else if (msg.type === "shared-tabs" && isPlainObject(msg.payload) && Array.isArray(msg.payload.tabs)) {
              sharedTabsSnapshot = msg.payload;
              if (mounted) render();
            } else if (msg.type === "tab-drag" && isPlainObject(msg.payload)) {
              remoteDragState = msg.payload;
            } else if (msg.type === "tab-drag-end") {
              remoteDragState = null;
              removeSplitDropOverlay();
            }
          };
        } catch (_err) {
          mmSyncChannel = null;
        }
      }

      if (!periodicLsTimer && typeof setInterval === "function") {
        periodicLsTimer = setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          if (!mounted || !state.tabBarEnabled) return;
          if (dataOverride && Array.isArray(dataOverride.tabs)) return;
          maybeFetchConversations(lastRenderedTabs, false);
        }, TITLE_FETCH_INTERVAL_MS);
        periodicLsTimer.unref?.();
      }

      ensureBodyObserver();
    }

    function unbindListeners() {
      if (!listenersBound) return;
      listenersBound = false;
      document.removeEventListener("contextmenu", onDocumentContextMenu, true);
      document.removeEventListener("click", onDocumentMenuClick, true);
      document.removeEventListener("click", onDocumentSidebarClick, true);
      document.removeEventListener("pointerdown", onDocumentPointerDown, true);
      document.removeEventListener("mousedown", onDocumentPointerDown, true);
      document.removeEventListener("wheel", onDocumentWheel, { capture: true });
      document.removeEventListener("scroll", onDocumentScroll, { capture: true });
      document.removeEventListener("pointerdown", onDocumentMiddleClickGuard, true);
      document.removeEventListener("mousedown", onDocumentMiddleClickGuard, true);
      document.removeEventListener("pointerup", onDocumentMiddleClickGuard, true);
      document.removeEventListener("mouseup", onDocumentMiddleClickGuard, true);
      document.removeEventListener("paste", onDocumentPaste, true);
      document.removeEventListener("keydown", onDocumentKeyDown, true);
      document.removeEventListener("input", onDocumentComposerInput, true);
      document.removeEventListener("dragover", onDocumentDragOver, true);
      document.removeEventListener("drop", onDocumentDrop, true);
      document.removeEventListener("dragend", onDocumentDragEnd, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("popstate", onLocationChange);
      window.removeEventListener(ROUTE_CHANGE_EVENT, onLocationChange);
      if (unsubBodyChildList) {
        unsubBodyChildList();
        unsubBodyChildList = null;
      }
      if (unsubBodyAttributes) {
        unsubBodyAttributes();
        unsubBodyAttributes = null;
      }
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("storage", onStorageChange);
      window.removeEventListener("agy:tabstrip-config-sync", onConfigTabStripSync);
      unbindHoverPrefetchListener();
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      if (periodicLsTimer) {
        clearInterval(periodicLsTimer);
        periodicLsTimer = null;
      }
      if (lsBootRetryTimer) {
        clearTimeout(lsBootRetryTimer);
        lsBootRetryTimer = null;
      }
      if (unsubConversationStore) {
        try {
          unsubConversationStore();
        } catch {}
        unsubConversationStore = null;
      }
      if (mmSyncChannel) {
        try {
          mmSyncChannel.close();
        } catch (_err) {
          // Ignore close errors.
        }
        mmSyncChannel = null;
      }
    }

    function mount(container) {
      if (container) mountContainer = container;
      mounted = true;
      lastRenderSignature = "";
      lastStructureSignature = "";
      applyDocumentAttrs();
      ensureElements();
      bindListeners();
      ensureBodyObserver();
      const store = getConversationStore();
      if (store) {
        ensureConversationStoreSubscription();
        hydrateFromConversationStore(store);
      }
      render();
      return rootEl;
    }

    function init(options = {}) {
      if (isPlainObject(options.callbacks)) {
        callbacks = { ...callbacks, ...options.callbacks };
      }
      if (isPlainObject(options.initialState)) {
        state = sanitizeTabStripState(options.initialState);
      }
      if (isPlainObject(options.multiMonitor)) {
        multiMonitorInfo = { ...options.multiMonitor };
        lastMmKey = safeKey(multiMonitorInfo);
      }
      if (isPlainObject(options.profile)) {
        profileInfo = { ...options.profile };
        lastProfileKey = safeKey(profileInfo);
      }
      if (options.dataOverride !== undefined) {
        setDataOverride(options.dataOverride);
      }
      return mount(options.container || null);
    }

    function setDataOverride(override) {
      if (!override) {
        dataOverride = null;
        if (mounted) render();
        return;
      }
      dataOverride = { ...override };
      if (isPlainObject(override.groups)) {
        const next = sanitizeTabStripState(state);
        for (const [gid, g] of Object.entries(override.groups)) {
          if (!isPlainObject(g)) continue;
          const res = createOrUpdateFolderGroup(next, { ...g, id: g.id || gid });
          next.groups[res.group.id] = res.group;
        }
        state = next;
      }
      if (Array.isArray(override.tabs)) {
        const next = sanitizeTabStripState(state);
        for (const t of override.tabs) {
          if (!isPlainObject(t)) continue;
          const cid = normalizeId(t.id);
          const gid = normalizeId(t.groupId);
          if (cid && gid && next.groups[gid]) {
            next.tabGroupMap[cid] = gid;
          }
          if (cid && t.pinned && !next.pinnedIds.includes(cid)) {
            next.pinnedIds.push(cid);
          }
        }
        state = next;
      }
      if (mounted) render();
    }

    function destroy(opts = {}) {
      const preserveLayout = Boolean(opts && opts.preserveLayout === true);
      closeContextMenu();
      removeSplitDropOverlay();
      stopHtml5AutoScroll();
      if (typeof activePtrDragAbort === "function") {
        const abort = activePtrDragAbort;
        activePtrDragAbort = null;
        try { abort(); } catch {}
      }
      activePtrDragWheel = null;
      activePtrDragSyncScroll = null;
      tabDragActive = false;
      inlineRenameConvId = "";
      stableSeenOrder = [];
      if (sidebarDragAbortController) {
        try { sidebarDragAbortController.abort(); } catch {}
        sidebarDragAbortController = null;
      }
      if (typeof document.querySelectorAll === "function") {
        for (const r of document.querySelectorAll("[data-agy-sidebar-drag-bound]")) {
          if (r.dataset) delete r.dataset.agySidebarDragBound;
          r.removeAttribute?.("data-agy-sidebar-drag-bound");
        }
      }
      if (layoutRafId !== null && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(layoutRafId);
        layoutRafId = null;
      }
      if (immediateRenderHandle !== null) {
        if (immediateRenderIsRaf && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(immediateRenderHandle);
        } else {
          clearTimeout(immediateRenderHandle);
        }
        immediateRenderHandle = null;
        immediateRenderIsRaf = false;
      }
      unbindListeners();
      if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
      if (restorePillEl && restorePillEl.parentNode) {
        restorePillEl.parentNode.removeChild(restorePillEl);
      }
      rootEl = null;
      restorePillEl = null;
      currentViewportEl = null;
      currentTabsTrackEl = null;
      mounted = false;
      lastRenderSignature = "";
      lastStructureSignature = "";
      lastProfileKey = "";
      lastMmKey = "";
      cachedLeftTrackWidth = 0;
      measuredTabWidths.clear();
      pendingRemovedTabs.clear();
      locallyUnpinnedTabs.clear();
      pendingRenames.clear();
      tabRefsById.clear();
      cachedSidebarShell = null;
      lastStaticClusterW = "";
      clearRightClusterClearance();
      lastSidebarDropEl = null;
      lastSidebarDropPos = "";
      spanMeasureAdjustments = 0;
      lastSpanAdjustSig = "";
      sidebarDomVersion = 0;
      lsConvVersion = 0;
      pendingOpsVersion = 0;
      lastSyncedPinnedOrderSig = "";
      lastSyncedPinnedOrderDomVer = -1;
      lastSyncedPinnedContainer = null;
      cachedDomTabs = null;
      cachedDomTabsKey = "";
      const docEl = document.documentElement;
      if (preserveLayout) {
        return;
      }
      if (docEl) {
        if (docEl.dataset) {
          delete docEl.dataset.agyCustomSidebar;
          delete docEl.dataset.agyNativeMode;
          delete docEl.dataset.agySidebarPos;
          delete docEl.dataset.agySidebarHidden;
          delete docEl.dataset.agyTabbarEnabled;
          delete docEl.dataset.agyTabbarPos;
          delete docEl.dataset.agySidebarVisible;
          delete docEl.dataset.agySidebarSide;
        }
        if (typeof docEl.removeAttribute === "function") {
          docEl.removeAttribute("data-agy-custom-sidebar");
          docEl.removeAttribute("data-agy-native-mode");
          docEl.removeAttribute("data-agy-sidebar-pos");
          docEl.removeAttribute("data-agy-sidebar-hidden");
          docEl.removeAttribute("data-agy-tabbar-enabled");
          docEl.removeAttribute("data-agy-tabbar-pos");
          docEl.removeAttribute("data-agy-sidebar-visible");
          docEl.removeAttribute("data-agy-sidebar-side");
        }
        docEl.style?.removeProperty?.("--agy-static-cluster-w");
      }
      clearHiddenSidebarPinned();
      if (typeof document.querySelectorAll === "function") {
        const taggedAttrs = [
          "data-agy-native-sidebar-wrap",
          "data-agy-native-sidebar-resizer",
          "data-agy-native-shell",
          "data-agy-hidden-sidebar-pinned",
        ];
        for (const attr of taggedAttrs) {
          try {
            const nodes = document.querySelectorAll(`[${attr}]`);
            for (const node of nodes) {
              node.removeAttribute?.(attr);
            }
          } catch (_err) {
            // Ignore selector failures in minimal synthetic DOMs.
          }
        }
      }
    }

    return {
      init,
      mount,
      syncRightClusterClearance,
      refresh: () => render(),
      getState: () => cloneState(state),
      setState: (nextState) => commitState(nextState),
      setPosition: (pos) => {
        const clean = String(pos || "").trim().toLowerCase();
        if (!VALID_POSITIONS.includes(clean)) return;
        if (clean === "top" || clean === "bottom") {
          commitState({ ...state, tabBarEnabled: true, tabBarPosition: clean, position: clean });
          maybeFetchConversations(lastRenderedTabs, true);
        } else {
          commitState({ ...state, sidebarVisible: true, sidebarPosition: clean });
        }
      },
      setTabBarEnabled: (enabled) => {
        const nextEnabled = Boolean(enabled);
        commitState({
          ...state,
          tabBarEnabled: nextEnabled,
          position: nextEnabled ? state.tabBarPosition : state.sidebarPosition,
        });
        if (nextEnabled) maybeFetchConversations(lastRenderedTabs, true);
      },
      toggleTabBar: () => {
        const nextEnabled = !state.tabBarEnabled;
        commitState({
          ...state,
          tabBarEnabled: nextEnabled,
          position: nextEnabled ? state.tabBarPosition : state.sidebarPosition,
        });
        if (nextEnabled) maybeFetchConversations(lastRenderedTabs, true);
      },
      setTabBarPosition: (pos) => {
        const clean = String(pos || "").trim().toLowerCase();
        if (clean !== "top" && clean !== "bottom") return;
        commitState({ ...state, tabBarEnabled: true, tabBarPosition: clean, position: clean });
        maybeFetchConversations(lastRenderedTabs, true);
      },
      setSidebarVisible: (visible) => commitState({ ...state, sidebarVisible: Boolean(visible) }),
      toggleSidebar: () => commitState({ ...state, sidebarVisible: !state.sidebarVisible }),
      setSidebarPosition: (pos) => {
        const clean = String(pos || "").trim().toLowerCase();
        if (clean !== "left" && clean !== "right") return;
        commitState({ ...state, sidebarVisible: true, sidebarPosition: clean });
      },
      setVisible: () => commitState({ ...state, visible: true }),
      toggleVisible: () => commitState({ ...state, visible: true }),
      togglePin: (convId) => commitState(togglePinTab(state, convId)),
      assignGroup: (convId, groupId) => commitState(assignTabToGroup(state, convId, groupId)),
      createGroup: (opts) => {
        const res = createOrUpdateFolderGroup(state, opts);
        commitState(res.state);
        return res.group;
      },
      deleteGroup: (groupId) => commitState(deleteFolderGroup(state, groupId)),
      toggleGroupCollapsed: (groupId) =>
        commitState(toggleGroupCollapsed(state, groupId)),
      openContextMenu,
      closeContextMenu,
      setCallbacks: (cbs) => {
        callbacks = isPlainObject(cbs) ? { ...callbacks, ...cbs } : {};
      },
      setDataOverride,
      getPinnedIds,
      applyActiveTabOptimistic,
      setMultiMonitorInfo: (info) => {
        const next = isPlainObject(info) ? { ...info } : null;
        const nextKey = safeKey(next);
        if (nextKey === lastMmKey) return;
        lastMmKey = nextKey;
        multiMonitorInfo = next;
        if (mounted) render();
      },
      setProfileInfo: (info) => {
        const next = isPlainObject(info) ? { ...info } : null;
        const nextKey = safeKey(next);
        if (nextKey === lastProfileKey) return;
        lastProfileKey = nextKey;
        profileInfo = next;
        if (mounted) render();
      },
      destroy,
      GROUP_COLORS,
      VALID_POSITIONS,
    };
  }

  const pureApi = {
    STORAGE_KEY,
    MM_SHARED_TABS_KEY,
    MM_SPAN_STATE_KEY,
    GROUP_COLORS,
    VALID_POSITIONS,
    DEFAULT_TAB_STRIP_STATE,
    sanitizeTabStripState,
    reorderTabs,
    computeTabInsertionIndex,
    computeDragAutoScrollSpeed,
    computeDropIndicatorOffset,
    togglePinTab,
    assignTabToGroup,
    createOrUpdateFolderGroup,
    deleteFolderGroup,
    toggleGroupCollapsed,
    buildOrderedTabRenderModel,
    estimateTabWidthPx,
    orderTabsForSpan,
    computeMultiMonitorTabSlice,
    formatCompactAge,
  };

  function installDarkmatterWordmarkLogo() {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    try {
      if (window.__dmWordmarkLogoObserver && typeof window.__dmWordmarkLogoObserver.disconnect === "function") {
        window.__dmWordmarkLogoObserver.disconnect();
      }
    } catch {}

    const LOGO_SRC = "/brand/svg/darkmatter-logo.svg";
    let applying = false;
    let scheduled = false;

    function isChevronTriggerNode(node) {
      if (!node || node.nodeType !== 1) return false;
      if (node.getAttribute?.("data-dm-logo-img") === "1") return false;
      if (node.getAttribute?.("data-dm-logo-chevron") === "1") return true;
      const ariaPopup = node.getAttribute?.("aria-haspopup") || "";
      if (ariaPopup === "menu" || ariaPopup === "listbox" || ariaPopup === "true") return true;
      const meta = [
        typeof node.className === "string" ? node.className : (node.getAttribute?.("class") || ""),
        node.getAttribute?.("aria-label") || "",
        node.getAttribute?.("title") || "",
        node.getAttribute?.("data-testid") || "",
      ].join(" ");
      if (/\b(?:chevron|caret|dropdown|menu-trigger)\b/i.test(meta)) return true;
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "SVG") {
        const useEl = node.querySelector?.("use");
        const href = useEl?.getAttribute?.("href") || useEl?.getAttribute?.("xlink:href") || "";
        if (/#csg-icon-77\b/.test(href)) return true;
      }
      return false;
    }

    function isWordmarkAlreadyPatched(el) {
      if (!el || el.getAttribute("data-dm-logo") !== "1") return false;
      const children = el.childNodes;
      if (!children || children.length < 1) return false;
      let hasLogoImg = false;
      for (let i = 0; i < children.length; i += 1) {
        const child = children[i];
        if (!child) continue;
        if (child.nodeType === 3) {
          if (child.nodeValue && child.nodeValue.trim()) return false;
          continue;
        }
        if (child.nodeType !== 1) return false;
        const tag = child.tagName ? child.tagName.toUpperCase() : "";
        if (
          !hasLogoImg &&
          tag === "IMG" &&
          child.getAttribute("data-dm-logo-img") === "1" &&
          child.getAttribute("src") === LOGO_SRC
        ) {
          hasLogoImg = true;
          continue;
        }
        if (child.getAttribute("data-dm-logo-chevron") === "1") {
          continue;
        }
        return false;
      }
      return hasLogoImg;
    }

    function applyWordmarkLogo() {
      if (applying) return;
      applying = true;
      try {
        const nodes = document.querySelectorAll('[data-testid="sidebar-header-wordmark"]');
        for (let i = 0; i < nodes.length; i += 1) {
          const el = nodes[i];
          if (!el) continue;
          if (el.parentElement && el.parentElement.getAttribute("data-dm-logo-wrap") !== "1") {
            el.parentElement.setAttribute("data-dm-logo-wrap", "1");
          }
          if (isWordmarkAlreadyPatched(el)) continue;

          const preservedChevrons = [];
          const existing = el.childNodes;
          for (let j = 0; j < existing.length; j += 1) {
            const child = existing[j];
            if (isChevronTriggerNode(child)) {
              child.setAttribute?.("data-dm-logo-chevron", "1");
              preservedChevrons.push(child);
            }
          }

          while (el.firstChild) {
            el.removeChild(el.firstChild);
          }
          const img = document.createElement("img");
          img.setAttribute("src", LOGO_SRC);
          img.setAttribute("width", "22");
          img.setAttribute("height", "22");
          img.setAttribute("alt", "Darkmatter");
          img.setAttribute("data-dm-logo-img", "1");
          img.setAttribute(
            "style",
            "display:block;width:22px;height:22px;flex-shrink:0;"
          );
          el.appendChild(img);
          for (let j = 0; j < preservedChevrons.length; j += 1) {
            el.appendChild(preservedChevrons[j]);
          }
          el.setAttribute("data-dm-logo", "1");
          if (el.getAttribute("aria-label") !== "Darkmatter") {
            el.setAttribute("aria-label", "Darkmatter");
          }
          if (el.style) {
            el.style.display = "inline-flex";
            el.style.alignItems = "center";
            el.style.justifyContent = "center";
            el.style.lineHeight = "0";
            if (preservedChevrons.length > 0) {
              el.style.gap = "2px";
            }
          }
        }
      } catch {}
      applying = false;
    }

    function scheduleApply() {
      if (applying || scheduled) return;
      scheduled = true;
      const run = () => {
        scheduled = false;
        applyWordmarkLogo();
      };
      if (typeof queueMicrotask === "function") {
        queueMicrotask(run);
      } else {
        setTimeout(run, 0);
      }
    }

    applyWordmarkLogo();
    if (document.readyState === "loading" && typeof document.addEventListener === "function") {
      document.addEventListener("DOMContentLoaded", applyWordmarkLogo, { once: true });
    }
    if (typeof MutationObserver === "function") {
      try {
        const obs = new MutationObserver(() => {
          scheduleApply();
        });
        const root = document.documentElement || document.body;
        if (root) {
          obs.observe(root, { childList: true, subtree: true, characterData: true });
        }
        window.__dmWordmarkLogoObserver = obs;
      } catch {}
    }
  }

  if (typeof window !== "undefined") {
    try { window.__agyTabStrip?.destroy?.({ preserveLayout: true }); } catch {}
    window.__agyTabStripGeneration = (Number(window.__agyTabStripGeneration) || 0) + 1;
    window.__agyTabStrip = createBrowserController();
    installDarkmatterWordmarkLogo();
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = pureApi;
  }
})();
