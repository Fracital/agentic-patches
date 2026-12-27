(() => {
  "use strict";

  const STORE_VERSION = 2;
  const DEFAULT_STORAGE_KEY = "agy:conversation-store:v1";
  const DEFAULT_MAX_PREFETCH = 32;
  const DEFAULT_MAX_AGE_MS = 30000;

  function normalizeId(raw) {
    return String(raw || "").trim();
  }

  function extractConversationId(conv) {
    if (!conv || typeof conv !== "object") return "";
    return normalizeId(conv.id || conv.cascadeId || conv.conversationId);
  }

  function cloneEntry(entry) {
    if (!entry || typeof entry !== "object") return entry;
    return { ...entry };
  }

  function getDefaultSessionStorage(win) {
    try {
      const target = win !== undefined ? win : typeof window !== "undefined" ? window : null;
      if (target && target.sessionStorage && typeof target.sessionStorage.getItem === "function") {
        return target.sessionStorage;
      }
    } catch {
      // Restricted or sandboxed context without sessionStorage.
    }
    return null;
  }

  function getWindowOrigin(win) {
    try {
      const target = win !== undefined ? win : typeof window !== "undefined" ? window : null;
      const raw =
        target && target.location && typeof target.location.origin === "string"
          ? target.location.origin.trim()
          : "";
      return raw && raw !== "null" ? raw : "";
    } catch {
      return "";
    }
  }

  function createConversationStore(opts = {}) {
    const now = typeof opts.now === "function" ? opts.now : () => Date.now();
    const explicitOrigin =
      typeof opts.origin === "string" && opts.origin.trim() ? opts.origin.trim() : "";
    const initialOrigin = explicitOrigin || getWindowOrigin(opts.window);
    const defaultStorageKey = initialOrigin
      ? `${DEFAULT_STORAGE_KEY}:${initialOrigin}`
      : DEFAULT_STORAGE_KEY;
    const storageKey =
      typeof opts.storageKey === "string" && opts.storageKey.trim()
        ? opts.storageKey.trim()
        : defaultStorageKey;
    const maxPrefetch =
      typeof opts.maxPrefetch === "number" && Number.isInteger(opts.maxPrefetch) && opts.maxPrefetch > 0
        ? opts.maxPrefetch
        : DEFAULT_MAX_PREFETCH;
    const explicitStorage = opts.sessionStorage !== undefined ? opts.sessionStorage : undefined;
    const autoPersist = opts.autoPersist !== false;

    const map = new Map();
    const subscribers = new Set();
    // Ordered oldest -> newest in insertion order; reversed on read for MRU-first prefetching.
    const prefetchLru = new Map();
    // Cached results from real prefetch(id, fetcher) calls, bounded by maxPrefetch.
    const prefetchedEntries = new Map();
    // Active in-flight prefetch promises keyed by normalized conversation id.
    const inFlightPrefetches = new Map();
    // Per-id generation counter so deletes invalidate in-flight prefetch writes.
    const prefetchGen = new Map();

    let currentRev = 0;
    let hasRev = false;
    let lastUpdatedAt = 0;
    let hasAppliedSnapshot = false;
    let persistTimer = null;
    const persistDebounceMs =
      typeof opts.persistDebounceMs === "number" && Number.isFinite(opts.persistDebounceMs) && opts.persistDebounceMs >= 0
        ? opts.persistDebounceMs
        : 50;

    function resolveStorage(override) {
      if (override !== undefined) return override;
      if (explicitStorage !== undefined) return explicitStorage;
      return getDefaultSessionStorage(opts.window);
    }

    function getList() {
      const out = [];
      for (const entry of map.values()) {
        out.push(cloneEntry(entry));
      }
      return out;
    }

    function get(id) {
      const key = normalizeId(id);
      if (!key) return undefined;
      const entry = map.get(key);
      return entry ? cloneEntry(entry) : undefined;
    }

    function getRev() {
      return currentRev;
    }

    function isFresh(maxAgeMs = DEFAULT_MAX_AGE_MS) {
      if (!hasAppliedSnapshot || lastUpdatedAt <= 0) return false;
      const budget = typeof maxAgeMs === "number" && Number.isFinite(maxAgeMs) ? maxAgeMs : DEFAULT_MAX_AGE_MS;
      if (budget < 0) return false;
      return now() - lastUpdatedAt <= budget;
    }

    function notify(event) {
      if (subscribers.size === 0) return;
      for (const fn of [...subscribers]) {
        try {
          fn(event);
        } catch {
          // Isolate subscriber errors so all listeners still run.
        }
      }
    }

    function subscribe(fn) {
      if (typeof fn !== "function") return () => {};
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    }

    function cancelScheduledPersist() {
      if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
    }

    function schedulePersist() {
      if (persistDebounceMs <= 0) {
        persistToSessionStorage();
        return;
      }
      if (persistTimer !== null) return;
      persistTimer = setTimeout(() => {
        persistTimer = null;
        persistToSessionStorage();
      }, persistDebounceMs);
      persistTimer.unref?.();
    }

    function persistToSessionStorage(storageOverride) {
      cancelScheduledPersist();
      const storage = resolveStorage(storageOverride);
      if (!storage || typeof storage.setItem !== "function") return false;
      try {
        const payload = {
          rev: currentRev,
          hasRev,
          updatedAt: lastUpdatedAt,
          list: getList(),
        };
        storage.setItem(storageKey, JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }

    function hydrateFromSessionStorage(storageOverride) {
      const storage = resolveStorage(storageOverride);
      if (!storage || typeof storage.getItem !== "function") return false;
      try {
        const raw = storage.getItem(storageKey);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.list)) return false;
        const parsedRev = typeof parsed.rev === "number" && Number.isFinite(parsed.rev) ? parsed.rev : null;
        if (hasRev && parsedRev !== null && parsedRev <= currentRev) {
          return false;
        }
        if (hasAppliedSnapshot && parsedRev === null) {
          return false;
        }
        map.clear();
        for (const item of parsed.list) {
          const id = extractConversationId(item);
          if (!id) continue;
          map.set(id, { ...cloneEntry(item), id });
        }
        if (parsedRev !== null && (parsed.hasRev === true || parsedRev > 0)) {
          currentRev = parsedRev;
          hasRev = true;
        }
        const parsedTs = typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0;
        lastUpdatedAt = parsedTs > 0 ? parsedTs : now();
        hasAppliedSnapshot = true;
        notify({ type: "hydrate", rev: currentRev, list: getList() });
        return true;
      } catch {
        return false;
      }
    }

    function resolveOrigin() {
      if (explicitOrigin) return explicitOrigin;
      return getWindowOrigin(opts.window);
    }

    function isOriginMismatch(incomingOrigin) {
      if (typeof incomingOrigin !== "string") return false;
      const trimmed = incomingOrigin.trim();
      if (!trimmed) return false;
      const expected = resolveOrigin();
      if (!expected) return false;
      return trimmed !== expected;
    }

    function applySnapshot(list, rev, applyOpts) {
      if (!Array.isArray(list)) return false;
      const incomingOrigin =
        applyOpts && typeof applyOpts.origin === "string" ? applyOpts.origin : "";
      if (isOriginMismatch(incomingOrigin)) {
        return false;
      }
      const allowEmpty = Boolean(applyOpts && applyOpts.allowEmpty === true);
      if (list.length === 0 && map.size > 0 && !allowEmpty) {
        return false;
      }
      const numericRev = typeof rev === "number" && Number.isFinite(rev) ? rev : null;
      if (numericRev !== null && hasRev && numericRev < currentRev) {
        return false;
      }
      map.clear();
      for (const item of list) {
        const id = extractConversationId(item);
        if (!id) continue;
        map.set(id, { ...cloneEntry(item), id });
      }
      if (numericRev !== null) {
        currentRev = numericRev;
        hasRev = true;
      }
      lastUpdatedAt = now();
      hasAppliedSnapshot = true;
      if (autoPersist) {
        persistToSessionStorage();
      }
      notify({ type: "snapshot", rev: currentRev, list: getList() });
      return true;
    }

    function mergePlainSubObj(prevObj, nextObj) {
      const a = prevObj && typeof prevObj === "object" && !Array.isArray(prevObj) ? prevObj : null;
      const b = nextObj && typeof nextObj === "object" && !Array.isArray(nextObj) ? nextObj : null;
      if (a && b) return { ...a, ...b };
      return b || a || undefined;
    }

    function applyUpsert(item) {
      const id = extractConversationId(item);
      if (!id) return false;
      const existing = map.get(id);
      const next = cloneEntry(item);
      if (existing) {
        const merged = { ...existing, ...next, id };
        const mergedAnnotations = mergePlainSubObj(existing.annotations, next.annotations);
        if (mergedAnnotations) merged.annotations = mergedAnnotations;
        const mergedMetadata = mergePlainSubObj(existing.metadata, next.metadata);
        if (mergedMetadata) merged.metadata = mergedMetadata;
        const mergedState = mergePlainSubObj(existing.state, next.state);
        if (mergedState) merged.state = mergedState;
        if (!Array.isArray(next.askUserTranscript) && Array.isArray(existing.askUserTranscript)) {
          merged.askUserTranscript = existing.askUserTranscript.slice();
        }
        map.set(id, merged);
      } else {
        map.set(id, { ...next, id });
      }
      return true;
    }

    function mergeTranscriptLists(existingList, incomingList) {
      const out = Array.isArray(existingList) ? existingList.slice() : [];
      for (const entry of Array.isArray(incomingList) ? incomingList : []) {
        if (!entry || typeof entry !== "object" || !entry.id) continue;
        if (out.some((e) => e && e.id === entry.id && e.kind === entry.kind)) continue;
        out.push({ ...entry });
      }
      out.sort((a, b) => (Number(a?.seq) || 0) - (Number(b?.seq) || 0));
      return out.slice(-200);
    }

    function setTranscript(rawId, entries) {
      const id = normalizeId(rawId);
      if (!id || !Array.isArray(entries)) return false;
      const existing = map.get(id) || { id };
      const nextList = mergeTranscriptLists([], entries);
      map.set(id, { ...existing, id, askUserTranscript: nextList });
      lastUpdatedAt = now();
      if (autoPersist) schedulePersist();
      notify({ type: "transcript", id, list: getList() });
      return true;
    }

    function appendTranscriptEntry(rawId, entry) {
      const id = normalizeId(rawId);
      if (!id || !entry || typeof entry !== "object" || !entry.id) return false;
      const existing = map.get(id) || { id };
      const nextList = mergeTranscriptLists(existing.askUserTranscript, [entry]);
      map.set(id, { ...existing, id, askUserTranscript: nextList });
      lastUpdatedAt = now();
      if (autoPersist) schedulePersist();
      notify({ type: "transcript", id, list: getList() });
      return true;
    }

    function getTranscript(rawId) {
      const id = normalizeId(rawId);
      if (!id) return [];
      const existing = map.get(id);
      const list = Array.isArray(existing?.askUserTranscript) ? existing.askUserTranscript : [];
      return list.map((e) => ({ ...e }));
    }

    function applyDelete(rawId) {
      const id = normalizeId(rawId);
      if (!id) return false;
      prefetchedEntries.delete(id);
      prefetchLru.delete(id);
      inFlightPrefetches.delete(id);
      prefetchGen.set(id, (prefetchGen.get(id) || 0) + 1);
      return map.delete(id);
    }

    function applyDelta(delta, rev, applyOpts) {
      if (!delta || typeof delta !== "object") return false;
      const incomingOrigin =
        applyOpts && typeof applyOpts.origin === "string" ? applyOpts.origin : delta.origin;
      if (isOriginMismatch(incomingOrigin)) {
        return false;
      }
      const numericRev = typeof rev === "number" && Number.isFinite(rev) ? rev : null;
      if (numericRev !== null && hasRev && numericRev <= currentRev) {
        return false;
      }

      let changed = false;
      if (Array.isArray(delta.upserts)) {
        for (const item of delta.upserts) {
          if (applyUpsert(item)) changed = true;
        }
      }
      if (Array.isArray(delta.conversations)) {
        for (const item of delta.conversations) {
          if (applyUpsert(item)) changed = true;
        }
      }
      if (Array.isArray(delta.deletes)) {
        for (const id of delta.deletes) {
          if (applyDelete(id)) changed = true;
        }
      }
      if (Array.isArray(delta.removed)) {
        for (const id of delta.removed) {
          if (applyDelete(id)) changed = true;
        }
      }
      if (Array.isArray(delta.remove)) {
        for (const id of delta.remove) {
          if (applyDelete(id)) changed = true;
        }
      }

      const kind = typeof delta.type === "string" ? delta.type.toLowerCase() : "";
      if (kind === "delete" || kind === "remove" || delta.deleted === true) {
        const targetId = extractConversationId(delta) || extractConversationId(delta.conversation);
        if (applyDelete(targetId)) changed = true;
      } else if (delta.conversation && typeof delta.conversation === "object") {
        if (applyUpsert(delta.conversation)) changed = true;
      } else if (
        !Array.isArray(delta.upserts) &&
        !Array.isArray(delta.conversations) &&
        !Array.isArray(delta.deletes) &&
        !Array.isArray(delta.removed) &&
        !Array.isArray(delta.remove)
      ) {
        const directId = extractConversationId(delta);
        if (directId && applyUpsert(delta)) {
          changed = true;
        }
      }

      if (numericRev !== null) {
        currentRev = numericRev;
        hasRev = true;
      }
      if (changed || numericRev !== null) {
        lastUpdatedAt = now();
        hasAppliedSnapshot = true;
        if (autoPersist && changed) {
          schedulePersist();
        }
        notify({ type: "delta", rev: currentRev, delta, list: getList() });
        return true;
      }
      return false;
    }

    function enqueuePrefetch(rawId) {
      const id = normalizeId(rawId);
      if (!id) return false;
      if (prefetchLru.has(id)) {
        prefetchLru.delete(id);
      }
      prefetchLru.set(id, now());
      while (prefetchLru.size > maxPrefetch) {
        const oldestKey = prefetchLru.keys().next().value;
        if (oldestKey === undefined) break;
        prefetchLru.delete(oldestKey);
        prefetchedEntries.delete(oldestKey);
      }
      return true;
    }

    function isPrefetchFresh(rawId, maxAgeMs = DEFAULT_MAX_AGE_MS) {
      const id = normalizeId(rawId);
      if (!id) return false;
      const entry = prefetchedEntries.get(id);
      if (!entry || entry.fetchedAt <= 0) return false;
      const budget =
        typeof maxAgeMs === "number" && Number.isFinite(maxAgeMs) ? maxAgeMs : DEFAULT_MAX_AGE_MS;
      if (budget < 0) return false;
      return now() - entry.fetchedAt <= budget;
    }

    function getPrefetched(rawId) {
      const id = normalizeId(rawId);
      if (!id) return undefined;
      const entry = prefetchedEntries.get(id);
      return entry ? entry.data : undefined;
    }

    function prefetch(rawId, fetcher, prefetchOpts = {}) {
      const id = normalizeId(rawId);
      if (!id) return Promise.resolve(null);
      const maxAgeMs =
        prefetchOpts && typeof prefetchOpts.maxAgeMs === "number" && Number.isFinite(prefetchOpts.maxAgeMs)
          ? prefetchOpts.maxAgeMs
          : DEFAULT_MAX_AGE_MS;
      const force = Boolean(prefetchOpts && prefetchOpts.force === true);

      enqueuePrefetch(id);

      if (!force && isPrefetchFresh(id, maxAgeMs)) {
        return Promise.resolve(prefetchedEntries.get(id).data);
      }
      if (inFlightPrefetches.has(id)) {
        return inFlightPrefetches.get(id);
      }
      if (typeof fetcher !== "function") {
        const cached = prefetchedEntries.get(id);
        return Promise.resolve(cached ? cached.data : null);
      }

      const gen = prefetchGen.get(id) || 0;
      let task;
      try {
        task = Promise.resolve(fetcher(id));
      } catch (err) {
        return Promise.reject(err);
      }

      const wrapped = task.then(
        (data) => {
          if (inFlightPrefetches.get(id) === wrapped) {
            inFlightPrefetches.delete(id);
          }
          if ((prefetchGen.get(id) || 0) !== gen) {
            return data;
          }
          if (data !== undefined && data !== null) {
            prefetchedEntries.set(id, { data, fetchedAt: now() });
            enqueuePrefetch(id);
          }
          return data;
        },
        (err) => {
          if (inFlightPrefetches.get(id) === wrapped) {
            inFlightPrefetches.delete(id);
          }
          throw err;
        }
      );

      inFlightPrefetches.set(id, wrapped);
      return wrapped;
    }

    function syncPrefetchPins(ids) {
      if (!Array.isArray(ids)) return;
      // Insert in reverse order so the first id in `ids` ends up most-recently-used.
      for (let i = ids.length - 1; i >= 0; i -= 1) {
        enqueuePrefetch(ids[i]);
      }
    }

    function getPrefetchQueue() {
      return Array.from(prefetchLru.keys()).reverse();
    }

    function dequeuePrefetch() {
      const queue = getPrefetchQueue();
      if (queue.length === 0) return null;
      const next = queue[0];
      prefetchLru.delete(next);
      return next;
    }

    function hasPrefetch(rawId) {
      const id = normalizeId(rawId);
      return id ? prefetchLru.has(id) : false;
    }

    function clearPrefetch() {
      prefetchLru.clear();
      prefetchedEntries.clear();
      inFlightPrefetches.clear();
    }

    function stats() {
      return {
        size: map.size,
        rev: currentRev,
        hasRev,
        lastUpdatedAt,
        prefetchSize: prefetchLru.size,
        prefetchedCacheSize: prefetchedEntries.size,
        inFlightPrefetches: inFlightPrefetches.size,
        subscribers: subscribers.size,
      };
    }

    if (opts.hydrateOnCreate === true) {
      hydrateFromSessionStorage();
    }

    return {
      version: STORE_VERSION,
      DEFAULT_STORAGE_KEY,
      applySnapshot,
      applyDelta,
      getList,
      get,
      getRev,
      subscribe,
      isFresh,
      prefetch,
      isPrefetchFresh,
      getPrefetched,
      enqueuePrefetch,
      touchPrefetch: enqueuePrefetch,
      syncPrefetchPins,
      getPrefetchQueue,
      dequeuePrefetch,
      hasPrefetch,
      clearPrefetch,
      hydrateFromSessionStorage,
      persistToSessionStorage,
      setTranscript,
      appendTranscriptEntry,
      getTranscript,
      stats,
    };
  }

  const api = {
    STORE_VERSION,
    DEFAULT_STORAGE_KEY,
    DEFAULT_MAX_PREFETCH,
    DEFAULT_MAX_AGE_MS,
    createConversationStore,
  };

  if (typeof window !== "undefined") {
    const prev = window.__agyConversationStore;
    if (!prev) {
      window.__agyConversationStore = createConversationStore({
        window,
        hydrateOnCreate: true,
      });
    } else if (prev.version !== STORE_VERSION || typeof prev.prefetch !== "function") {
      const next = createConversationStore({
        window,
        hydrateOnCreate: false,
      });
      try {
        const prevList = typeof prev.getList === "function" ? prev.getList() : [];
        const prevRev = typeof prev.getRev === "function" ? prev.getRev() : 0;
        if (Array.isArray(prevList) && prevList.length > 0) {
          next.applySnapshot(prevList, prevRev);
        }
      } catch {}
      try {
        const prevQueue = typeof prev.getPrefetchQueue === "function" ? prev.getPrefetchQueue() : [];
        if (Array.isArray(prevQueue) && prevQueue.length > 0) {
          next.syncPrefetchPins(prevQueue);
        }
      } catch {}
      window.__agyConversationStore = next;
    }
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
