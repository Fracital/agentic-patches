(() => {
  "use strict";

  const IGNORE_SELECTOR = "#agy-browser-tabstrip, #agy-account-menu, #agy-fx-bg-host";
  const ROUTE_CHANGE_EVENT = "agy:route-change";
  const FRAME_BUDGET_MS = 12;

  function makeEvent(win, type, detail) {
    if (typeof win?.CustomEvent === "function") {
      return new win.CustomEvent(type, { detail: detail ?? null });
    }
    if (typeof CustomEvent === "function") {
      return new CustomEvent(type, { detail: detail ?? null });
    }
    return { type, detail: detail ?? null };
  }

  function createDomBus(env = {}) {
    const win = env.window !== undefined ? env.window : typeof window !== "undefined" ? window : null;
    const doc = env.document !== undefined ? env.document : typeof document !== "undefined" ? document : null;
    const MO =
      env.MutationObserver !== undefined
        ? env.MutationObserver
        : typeof MutationObserver === "function"
          ? MutationObserver
          : null;
    const raf =
      env.requestAnimationFrame ||
      (typeof win?.requestAnimationFrame === "function" ? (cb) => win.requestAnimationFrame(cb) : null) ||
      (typeof requestAnimationFrame === "function" ? requestAnimationFrame : null);
    const caf =
      env.cancelAnimationFrame ||
      (typeof win?.cancelAnimationFrame === "function" ? (id) => win.cancelAnimationFrame(id) : null) ||
      (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : null);
    const setT = env.setTimeout || (typeof setTimeout === "function" ? setTimeout : null);
    const clearT = env.clearTimeout || (typeof clearTimeout === "function" ? clearTimeout : null);
    const now =
      env.now ||
      (typeof performance !== "undefined" && typeof performance.now === "function"
        ? () => performance.now()
        : () => Date.now());
    const frameBudgetMs =
      typeof env.frameBudgetMs === "number" && Number.isFinite(env.frameBudgetMs) && env.frameBudgetMs > 0
        ? env.frameBudgetMs
        : FRAME_BUDGET_MS;

    const taskQueue = [];
    let taskHead = 0;
    let scheduled = false;
    let scheduledKind = null;
    let scheduledHandle = null;
    let flushing = false;

    const childListSubs = new Set();
    const characterDataSubs = new Set();
    const attributeSubs = new Set();
    const pendingCharNodes = new Set();
    let charFlushQueued = false;

    let mainObserver = null;
    let attrObserver = null;
    let currentAttrFilterKey = "";

    function isIgnoredNode(node, extraSelector) {
      if (!node || typeof node !== "object") return true;
      const el = node.nodeType === 1 ? node : node.parentElement || node.parentNode || null;
      if (!el || typeof el.closest !== "function") return false;
      try {
        if (el.closest(IGNORE_SELECTOR)) return true;
        if (extraSelector && el.closest(extraSelector)) return true;
      } catch (_err) {
        return false;
      }
      return false;
    }

    function cancelScheduled() {
      if (!scheduled) return;
      if (scheduledKind === "raf" && caf && scheduledHandle != null) {
        try { caf(scheduledHandle); } catch {}
      } else if (scheduledKind === "timeout" && clearT && scheduledHandle != null) {
        try { clearT(scheduledHandle); } catch {}
      }
      scheduled = false;
      scheduledKind = null;
      scheduledHandle = null;
    }

    function matchesExtraSelector(node, extraSelector) {
      if (!extraSelector || !node || typeof node !== "object") return false;
      const el = node.nodeType === 1 ? node : node.parentElement || node.parentNode || null;
      if (!el || typeof el.closest !== "function") return false;
      try {
        return Boolean(el.closest(extraSelector));
      } catch (_err) {
        return false;
      }
    }

    function scheduleFlush() {
      if (scheduled || taskHead >= taskQueue.length) return;
      scheduled = true;
      if (raf) {
        scheduledKind = "raf";
        scheduledHandle = raf(() => {
          scheduled = false;
          scheduledKind = null;
          scheduledHandle = null;
          flush();
        });
      } else if (setT) {
        scheduledKind = "timeout";
        scheduledHandle = setT(() => {
          scheduled = false;
          scheduledKind = null;
          scheduledHandle = null;
          flush();
        }, 16);
      } else {
        scheduled = false;
        flush();
      }
    }

    function flush() {
      if (flushing) return;
      flushing = true;
      try {
        const start = now();
        let ran = 0;
        while (taskHead < taskQueue.length) {
          if (ran > 0 && now() - start >= frameBudgetMs) {
            break;
          }
          const task = taskQueue[taskHead];
          taskQueue[taskHead] = undefined;
          taskHead += 1;
          ran += 1;
          if (typeof task === "function") {
            try {
              task();
            } catch (_err) {
              // Keep draining remaining tasks even if one subscriber throws.
            }
          }
        }
        if (taskHead >= taskQueue.length) {
          taskQueue.length = 0;
          taskHead = 0;
        } else if (taskHead > 64 && taskHead * 2 >= taskQueue.length) {
          taskQueue.splice(0, taskHead);
          taskHead = 0;
        }
      } finally {
        flushing = false;
      }
      if (taskHead < taskQueue.length) {
        scheduleFlush();
      }
    }

    function enqueue(fn) {
      if (typeof fn !== "function") return;
      taskQueue.push(fn);
      scheduleFlush();
    }

    function scheduleCharacterDataFlush() {
      if (charFlushQueued || pendingCharNodes.size === 0 || characterDataSubs.size === 0) return;
      charFlushQueued = true;
      enqueue(() => {
        charFlushQueued = false;
        if (pendingCharNodes.size === 0) return;
        const batch = Array.from(pendingCharNodes);
        pendingCharNodes.clear();
        for (const sub of characterDataSubs) {
          const filtered = [];
          for (let i = 0; i < batch.length; i += 1) {
            const node = batch[i];
            if (!node) continue;
            if (sub.ignoreSelector && matchesExtraSelector(node, sub.ignoreSelector)) continue;
            if (typeof sub.filter === "function") {
              try {
                if (!sub.filter(node)) continue;
              } catch (_err) {
                continue;
              }
            }
            filtered.push(node);
          }
          if (filtered.length > 0) {
            try {
              sub.cb(filtered);
            } catch (_err) {
              // Isolate subscriber errors.
            }
          }
        }
      });
    }

    function handleMainMutations(mutations) {
      if (!Array.isArray(mutations) || mutations.length === 0) return;
      if (doc && doc.hidden) return;

      const addedNodes = [];
      let sawCharData = false;

      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        if (!m) continue;
        if (m.type === "characterData") {
          const t = m.target;
          if (characterDataSubs.size > 0 && t && t.nodeType === 3 && !isIgnoredNode(t)) {
            pendingCharNodes.add(t);
            sawCharData = true;
          }
          continue;
        }
        if (m.type === "childList" && childListSubs.size > 0) {
          const added = m.addedNodes;
          if (added && added.length > 0) {
            for (let j = 0; j < added.length; j += 1) {
              const n = added[j];
              if (!n || isIgnoredNode(n)) continue;
              addedNodes.push(n);
            }
          }
        }
      }

      if (addedNodes.length > 0 && childListSubs.size > 0) {
        for (const sub of childListSubs) {
          const out = sub.ignoreSelector
            ? addedNodes.filter((n) => !matchesExtraSelector(n, sub.ignoreSelector))
            : addedNodes;
          if (out.length === 0) continue;
          if (sub.sync) {
            try {
              sub.cb(out);
            } catch (_err) {
              // Isolate subscriber errors.
            }
          } else {
            const copy = out.slice();
            enqueue(() => sub.cb(copy));
          }
        }
      }

      if (sawCharData) {
        scheduleCharacterDataFlush();
      }
    }

    function handleAttributeMutations(mutations) {
      if (!Array.isArray(mutations) || mutations.length === 0) return;
      if (doc && doc.hidden) return;
      for (const sub of attributeSubs) {
        const matched = [];
        for (let i = 0; i < mutations.length; i += 1) {
          const m = mutations[i];
          if (!m || m.type !== "attributes") continue;
          if (sub.filterSet && !sub.filterSet.has(m.attributeName)) continue;
          if (isIgnoredNode(m.target, sub.ignoreSelector)) continue;
          matched.push(m);
        }
        if (matched.length === 0) continue;
        if (sub.sync) {
          try {
            sub.cb(matched);
          } catch (_err) {
            // Isolate subscriber errors.
          }
        } else {
          enqueue(() => sub.cb(matched));
        }
      }
    }

    function ensureMainObserver() {
      if (mainObserver || !MO || !doc) return;
      const root = doc.documentElement || doc.body;
      if (!root) return;
      mainObserver = new MO(handleMainMutations);
      mainObserver.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    function maybeDisconnectMainObserver() {
      if (childListSubs.size === 0 && characterDataSubs.size === 0 && mainObserver) {
        try { mainObserver.disconnect(); } catch {}
        mainObserver = null;
      }
    }

    function syncAttributeObserver() {
      if (attributeSubs.size === 0) {
        if (attrObserver) {
          try { attrObserver.disconnect(); } catch {}
          attrObserver = null;
          currentAttrFilterKey = "";
        }
        return;
      }
      if (!MO || !doc) return;
      const root = doc.body || doc.documentElement;
      if (!root) return;

      const allAttrs = new Set();
      let unfiltered = false;
      for (const sub of attributeSubs) {
        if (!sub.filterSet) {
          unfiltered = true;
          break;
        }
        for (const attr of sub.filterSet) allAttrs.add(attr);
      }

      const nextKey = unfiltered ? "*" : Array.from(allAttrs).sort().join(",");
      if (attrObserver && currentAttrFilterKey === nextKey) return;
      if (attrObserver) {
        try { attrObserver.disconnect(); } catch {}
        attrObserver = null;
      }
      attrObserver = new MO(handleAttributeMutations);
      const opts = { attributes: true, subtree: true };
      if (!unfiltered && allAttrs.size > 0) {
        opts.attributeFilter = Array.from(allAttrs);
      }
      attrObserver.observe(root, opts);
      currentAttrFilterKey = nextKey;
    }

    function subscribeChildList(cb, opts = {}) {
      if (typeof cb !== "function") return () => {};
      const sub = {
        cb,
        ignoreSelector: typeof opts.ignoreSelector === "string" ? opts.ignoreSelector : "",
        sync: Boolean(opts.sync),
      };
      childListSubs.add(sub);
      ensureMainObserver();
      return () => {
        childListSubs.delete(sub);
        maybeDisconnectMainObserver();
      };
    }

    function subscribeCharacterData(cb, opts = {}) {
      if (typeof cb !== "function") return () => {};
      const sub = {
        cb,
        ignoreSelector: typeof opts.ignoreSelector === "string" ? opts.ignoreSelector : "",
        filter: typeof opts.filter === "function" ? opts.filter : null,
      };
      characterDataSubs.add(sub);
      ensureMainObserver();
      return () => {
        characterDataSubs.delete(sub);
        maybeDisconnectMainObserver();
      };
    }

    function subscribeAttributes(cb, opts = {}) {
      if (typeof cb !== "function") return () => {};
      const filterList = Array.isArray(opts.attributeFilter)
        ? opts.attributeFilter.filter((x) => typeof x === "string" && x.length > 0)
        : null;
      const sub = {
        cb,
        ignoreSelector: typeof opts.ignoreSelector === "string" ? opts.ignoreSelector : "",
        filterSet: filterList && filterList.length > 0 ? new Set(filterList) : null,
        sync: Boolean(opts.sync),
      };
      attributeSubs.add(sub);
      syncAttributeObserver();
      return () => {
        attributeSubs.delete(sub);
        syncAttributeObserver();
      };
    }

    function emitRouteChange(detail) {
      if (!win || typeof win.dispatchEvent !== "function") return false;
      const ev = makeEvent(win, ROUTE_CHANGE_EVENT, detail);
      try {
        win.dispatchEvent(ev);
        return ev;
      } catch (_err) {
        return false;
      }
    }

    function onRouteChange(handler) {
      if (!win || typeof win.addEventListener !== "function" || typeof handler !== "function") {
        return () => {};
      }
      win.addEventListener(ROUTE_CHANGE_EVENT, handler);
      return () => {
        if (typeof win.removeEventListener === "function") {
          win.removeEventListener(ROUTE_CHANGE_EVENT, handler);
        }
      };
    }

    function stats() {
      return {
        pending: taskQueue.length - taskHead,
        pendingCharNodes: pendingCharNodes.size,
        observerCount: (mainObserver ? 1 : 0) + (attrObserver ? 1 : 0),
        childListSubs: childListSubs.size,
        characterDataSubs: characterDataSubs.size,
        attributeSubs: attributeSubs.size,
      };
    }

    function destroy() {
      cancelScheduled();
      taskQueue.length = 0;
      taskHead = 0;
      pendingCharNodes.clear();
      charFlushQueued = false;
      childListSubs.clear();
      characterDataSubs.clear();
      attributeSubs.clear();
      if (mainObserver) {
        try { mainObserver.disconnect(); } catch {}
        mainObserver = null;
      }
      if (attrObserver) {
        try { attrObserver.disconnect(); } catch {}
        attrObserver = null;
        currentAttrFilterKey = "";
      }
    }

    return {
      IGNORE_SELECTOR,
      ROUTE_CHANGE_EVENT,
      FRAME_BUDGET_MS: frameBudgetMs,
      isIgnoredNode,
      enqueue,
      flush,
      subscribeChildList,
      subscribeCharacterData,
      subscribeAttributes,
      emitRouteChange,
      onRouteChange,
      stats,
      destroy,
    };
  }

  const api = {
    createDomBus,
    IGNORE_SELECTOR,
    ROUTE_CHANGE_EVENT,
    FRAME_BUDGET_MS,
  };

  if (typeof window !== "undefined" && !window.__agyDomBus) {
    window.__agyDomBus = createDomBus();
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
