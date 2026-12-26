(function () {
  "use strict";

  const OVERLAY_ID = "agy-tab-ghost-overlay";
  const COMPOSER_SELECTOR =
    "textarea, [contenteditable='true'][role='textbox'], .ProseMirror, [data-lexical-editor='true']";
  const EXCLUDE_SELECTOR =
    "#agy-account-menu, #agy-settings-accounts-view, #agy-settings-mods-view, #agy-settings-multimonitor-view, #agy-setup-backdrop, #agy-add-account-modal, [role='dialog'], .monaco-editor";
  const POPUP_SELECTOR = "[role='listbox'], [role='menu'], [cmdk-list], [data-radix-popper-content-wrapper]";
  const MENTION_TRIGGER_RE = /(?:^|\s)@[^\s]*$/;
  const SLASH_TRIGGER_RE = /(?:^|\s)\/[^\s]*$/;

  function hasTriggerTokenAtCaret(text) {
    const s = String(text || "");
    return MENTION_TRIGGER_RE.test(s) || SLASH_TRIGGER_RE.test(s);
  }
  const DEFAULT_DEBOUNCE_MS = 260;
  const MIN_PREFIX_LENGTH = 4;
  const MAX_CACHE_ENTRIES = 64;

  function computeNextWordChunk(suggestion) {
    const s = String(suggestion || "");
    if (!s) return "";
    // Match optional leading whitespace plus one word token (or punctuation run), keeping trailing space if single.
    const m = s.match(/^(\s*(?:\S+))/);
    return m ? m[1] : s;
  }

  function reconcileTypedPrefix(prevPrefix, nextPrefix, currentSuggestion) {
    const prev = String(prevPrefix || "");
    const next = String(nextPrefix || "");
    const sugg = String(currentSuggestion || "");
    if (!sugg || !next.startsWith(prev)) return null;
    const typed = next.slice(prev.length);
    if (!typed) return sugg;
    if (sugg.startsWith(typed)) {
      return sugg.slice(typed.length);
    }
    return null;
  }

  function isPopupVisible(doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return false;
    const nodes = doc.querySelectorAll(POPUP_SELECTOR);
    for (const node of nodes) {
      if (!node || node.hidden) continue;
      if (typeof node.getBoundingClientRect === "function") {
        const rect = node.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) return true;
      } else if (node.style?.display !== "none" && node.style?.visibility !== "hidden") {
        return true;
      }
    }
    return false;
  }

  function createTabAutocomplete(options) {
    const opts = options && typeof options === "object" ? options : {};
    const doc = opts.document || (typeof document !== "undefined" ? document : null);
    const win = opts.window || (typeof window !== "undefined" ? window : null);
    const isEnabled = typeof opts.isEnabled === "function" ? opts.isEnabled : () => true;
    const requestCompletion =
      typeof opts.requestCompletion === "function" ? opts.requestCompletion : async () => ({ suggestion: "" });
    const debounceMs = typeof opts.debounceMs === "number" ? opts.debounceMs : DEFAULT_DEBOUNCE_MS;
    const setTimer = typeof opts.setTimeout === "function" ? opts.setTimeout : (...a) => setTimeout(...a);
    const clearTimer = typeof opts.clearTimeout === "function" ? opts.clearTimeout : (id) => clearTimeout(id);

    const cache = new Map();
    let destroyed = false;
    let debounceTimer = null;
    let abortCtrl = null;
    let activeComposer = null;
    let activePrefix = "";
    let activeSuggestion = "";
    let overlayEl = null;
    let textEl = null;
    let badgeEl = null;

    function getCache(key) {
      if (!cache.has(key)) return undefined;
      const val = cache.get(key);
      cache.delete(key);
      cache.set(key, val);
      return val;
    }

    function setCache(key, val) {
      if (cache.has(key)) cache.delete(key);
      cache.set(key, val);
      while (cache.size > MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value;
        cache.delete(oldest);
      }
    }

    function isComposer(el) {
      if (!el || typeof el.matches !== "function") return false;
      if (!el.matches(COMPOSER_SELECTOR)) return false;
      if (typeof el.closest === "function" && el.closest(EXCLUDE_SELECTOR)) return false;
      return true;
    }

    function getTextAndCaret(el) {
      if (!el) return null;
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const value = String(el.value || "");
        const start = typeof el.selectionStart === "number" ? el.selectionStart : value.length;
        const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
        return { text: value, start, end, collapsedAtEnd: start === end && end === value.length };
      }
      const value = String(el.textContent || "").replace(/\r\n/g, "\n");
      const sel = win && typeof win.getSelection === "function" ? win.getSelection() : null;
      if (!sel || !sel.rangeCount) {
        return { text: value, start: value.length, end: value.length, collapsedAtEnd: true };
      }
      const range = sel.getRangeAt(0);
      if (!range || !range.collapsed) {
        return { text: value, start: 0, end: value.length, collapsedAtEnd: false };
      }
      try {
        const pre = range.cloneRange();
        pre.selectNodeContents(el);
        pre.setEnd(range.endContainer, range.endOffset);
        const pos = pre.toString().length;
        return { text: value, start: pos, end: pos, collapsedAtEnd: pos === value.length };
      } catch {
        return { text: value, start: value.length, end: value.length, collapsedAtEnd: true };
      }
    }

    function ensureOverlay() {
      if (!doc || !doc.body) return null;
      if (overlayEl && overlayEl.isConnected !== false) return overlayEl;
      overlayEl = doc.getElementById(OVERLAY_ID);
      if (!overlayEl) {
        overlayEl = doc.createElement("div");
        overlayEl.id = OVERLAY_ID;
        overlayEl.className = "agy-tab-ghost-overlay";
        overlayEl.setAttribute("aria-hidden", "true");
        textEl = doc.createElement("span");
        textEl.className = "agy-tab-ghost-text";
        badgeEl = doc.createElement("span");
        badgeEl.className = "agy-tab-ghost-badge";
        badgeEl.textContent = "Tab";
        overlayEl.appendChild(textEl);
        overlayEl.appendChild(badgeEl);
        doc.body.appendChild(overlayEl);
      } else {
        textEl = overlayEl.querySelector?.(".agy-tab-ghost-text") || null;
        badgeEl = overlayEl.querySelector?.(".agy-tab-ghost-badge") || null;
      }
      return overlayEl;
    }

    function hideOverlay() {
      if (overlayEl) {
        overlayEl.style.display = "none";
      }
    }

    function clearPending() {
      if (debounceTimer !== null) {
        clearTimer(debounceTimer);
        debounceTimer = null;
      }
      if (abortCtrl) {
        try {
          abortCtrl.abort();
        } catch {}
        abortCtrl = null;
      }
    }

    function dismiss() {
      clearPending();
      activeSuggestion = "";
      activePrefix = "";
      hideOverlay();
    }

    function measureTextareaCaret(el) {
      if (!doc || !win || typeof win.getComputedStyle !== "function") return null;
      const rect = el.getBoundingClientRect?.();
      if (!rect) return null;
      try {
        const cs = win.getComputedStyle(el);
        const mirror = doc.createElement("div");
        mirror.style.position = "fixed";
        mirror.style.visibility = "hidden";
        mirror.style.pointerEvents = "none";
        mirror.style.whiteSpace = "pre-wrap";
        mirror.style.wordWrap = "break-word";
        mirror.style.top = "0";
        mirror.style.left = "-9999px";
        mirror.style.width = `${rect.width}px`;
        for (const prop of [
          "fontFamily",
          "fontSize",
          "fontWeight",
          "lineHeight",
          "letterSpacing",
          "paddingTop",
          "paddingRight",
          "paddingBottom",
          "paddingLeft",
          "borderTopWidth",
          "borderLeftWidth",
          "boxSizing",
        ]) {
          mirror.style[prop] = cs[prop];
        }
        mirror.textContent = String(el.value || "").slice(0, el.selectionEnd ?? el.value.length);
        const marker = doc.createElement("span");
        marker.textContent = "\u200b";
        mirror.appendChild(marker);
        doc.body.appendChild(mirror);
        const markerRect = marker.getBoundingClientRect();
        const mirrorRect = mirror.getBoundingClientRect();
        mirror.remove();
        const top = rect.top + (markerRect.top - mirrorRect.top) - (el.scrollTop || 0);
        const left = rect.left + (markerRect.left - mirrorRect.left) - (el.scrollLeft || 0);
        return { top, left, height: markerRect.height || parseFloat(cs.lineHeight) || 20, maxWidth: Math.max(80, rect.right - left - 12) };
      } catch {
        return null;
      }
    }

    function positionOverlay(el) {
      if (isPopupVisible(doc)) {
        dismiss();
        return;
      }
      const ov = ensureOverlay();
      if (!ov || !el || !activeSuggestion) return;
      if (textEl) textEl.textContent = activeSuggestion;
      if (win && typeof win.getComputedStyle === "function") {
        const cs = win.getComputedStyle(el);
        ov.style.fontFamily = cs.fontFamily;
        ov.style.fontSize = cs.fontSize;
        ov.style.lineHeight = cs.lineHeight;
      }
      let pos = null;
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        pos = measureTextareaCaret(el);
      } else if (win && typeof win.getSelection === "function") {
        const sel = win.getSelection();
        if (sel && sel.rangeCount > 0) {
          const r = sel.getRangeAt(0).getBoundingClientRect?.();
          const elRect = el.getBoundingClientRect?.();
          if (r && (r.width > 0 || r.height > 0 || r.top > 0 || r.left > 0)) {
            const rightBound = elRect ? elRect.right : r.left + 260;
            pos = {
              top: r.top,
              left: r.left,
              height: r.height || 20,
              maxWidth: Math.max(80, rightBound - r.left - 8),
            };
          } else if (elRect) {
            pos = { top: elRect.top, left: elRect.left, height: 20, maxWidth: Math.max(80, elRect.width - 16) };
          }
        }
      }
      if (!pos) {
        ov.style.display = "block";
        return;
      }
      ov.style.display = "inline-flex";
      ov.style.top = `${Math.round(pos.top)}px`;
      ov.style.left = `${Math.round(pos.left)}px`;
      ov.style.maxWidth = `${Math.round(pos.maxWidth)}px`;
    }

    function insertTextAtCaret(el, chunk) {
      if (!el || !chunk) return;
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const proto =
          el.tagName === "TEXTAREA"
            ? win?.HTMLTextAreaElement?.prototype
            : win?.HTMLInputElement?.prototype;
        const desc = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
        const nextVal = String(el.value || "") + chunk;
        if (desc && typeof desc.set === "function") {
          desc.set.call(el, nextVal);
        } else {
          el.value = nextVal;
        }
        try {
          el.setSelectionRange?.(nextVal.length, nextVal.length);
        } catch {}
        try {
          const EventCtor = win?.InputEvent || win?.Event;
          if (EventCtor) {
            el.dispatchEvent(new EventCtor("input", { bubbles: true, cancelable: true, data: chunk, inputType: "insertText" }));
          }
        } catch {}
        return;
      }
      let inserted = false;
      try {
        el.focus?.({ preventScroll: true });
        if (doc && typeof doc.execCommand === "function") {
          inserted = Boolean(doc.execCommand("insertText", false, chunk));
        }
      } catch {}
      if (!inserted) {
        const isManagedRichEditor =
          el.getAttribute?.("data-lexical-editor") === "true" ||
          Boolean(el.classList?.contains?.("ProseMirror")) ||
          Boolean(el.isContentEditable) ||
          el.getAttribute?.("contenteditable") === "true";
        if (isManagedRichEditor) {
          // Never clobber textContent on managed rich editors (Lexical/ProseMirror/React contenteditable).
          // Replacing child nodes breaks React reconciliation and triggers removeChild NotFoundError.
          return;
        }
        el.textContent = String(el.textContent || "") + chunk;
        try {
          const EventCtor = win?.InputEvent || win?.Event;
          if (EventCtor) {
            el.dispatchEvent(new EventCtor("input", { bubbles: true, cancelable: true, data: chunk, inputType: "insertText" }));
          }
        } catch {}
      }
    }

    function acceptChunk(chunk) {
      if (!activeComposer || !activeSuggestion || !chunk) return false;
      const el = activeComposer;
      const remaining = activeSuggestion.startsWith(chunk) ? activeSuggestion.slice(chunk.length) : "";
      activePrefix += chunk;
      activeSuggestion = remaining;
      insertTextAtCaret(el, chunk);
      if (activeSuggestion) {
        positionOverlay(el);
      } else {
        hideOverlay();
      }
      return true;
    }

    async function fetchSuggestion(el, prefix) {
      if (destroyed || !isEnabled() || isPopupVisible(doc) || hasTriggerTokenAtCaret(prefix)) {
        dismiss();
        return;
      }
      const cached = getCache(prefix);
      if (cached !== undefined) {
        if (activeComposer !== el || !cached) return;
        const cur = getTextAndCaret(el);
        if (!cur || !cur.collapsedAtEnd || cur.text !== prefix || hasTriggerTokenAtCaret(cur.text.slice(0, cur.end))) {
          dismiss();
          return;
        }
        activePrefix = prefix;
        activeSuggestion = cached;
        positionOverlay(el);
        return;
      }
      if (abortCtrl) {
        try {
          abortCtrl.abort();
        } catch {}
      }
      const ctrl = typeof AbortController === "function" ? new AbortController() : null;
      abortCtrl = ctrl;
      try {
        const res = await requestCompletion({ prefix, suffix: "", recentContext: "" }, ctrl ? ctrl.signal : undefined);
        if (ctrl && ctrl.signal?.aborted) return;
        if (abortCtrl === ctrl) abortCtrl = null;
        if (destroyed || !isEnabled() || isPopupVisible(doc)) {
          dismiss();
          return;
        }
        const suggestion = typeof res?.suggestion === "string" ? res.suggestion : "";
        setCache(prefix, suggestion);
        if (!suggestion || activeComposer !== el) return;
        const cur = getTextAndCaret(el);
        if (!cur || !cur.collapsedAtEnd || cur.text !== prefix || hasTriggerTokenAtCaret(cur.text.slice(0, cur.end))) {
          dismiss();
          return;
        }
        activePrefix = prefix;
        activeSuggestion = suggestion;
        positionOverlay(el);
      } catch {
        if (abortCtrl === ctrl) abortCtrl = null;
      }
    }

    function onInput(ev) {
      if (destroyed) return;
      const target = ev?.target;
      if (!isComposer(target)) return;
      if (!isEnabled() || isPopupVisible(doc)) {
        dismiss();
        return;
      }
      const state = getTextAndCaret(target);
      if (!state || !state.collapsedAtEnd || state.text.trim().length < MIN_PREFIX_LENGTH) {
        dismiss();
        return;
      }
      if (hasTriggerTokenAtCaret(state.text.slice(0, state.end))) {
        dismiss();
        return;
      }
      if (activeComposer === target && activeSuggestion) {
        const nextSugg = reconcileTypedPrefix(activePrefix, state.text, activeSuggestion);
        if (nextSugg !== null) {
          activePrefix = state.text;
          activeSuggestion = nextSugg;
          if (activeSuggestion) {
            positionOverlay(target);
            return;
          }
          hideOverlay();
        }
      }
      activeComposer = target;
      clearPending();
      activeSuggestion = "";
      activePrefix = state.text;
      hideOverlay();
      const capturedPrefix = state.text;
      debounceTimer = setTimer(() => {
        debounceTimer = null;
        void fetchSuggestion(target, capturedPrefix);
      }, debounceMs);
    }

    function onKeyDown(ev) {
      if (destroyed || !ev) return;
      const target = ev.target;
      if (!isComposer(target)) return;
      if (!activeSuggestion || activeComposer !== target) {
        if (ev.key === "Enter" && !ev.shiftKey) dismiss();
        return;
      }
      if (ev.key === "Escape") {
        ev.preventDefault?.();
        dismiss();
        return;
      }
      if (ev.key === "Enter" && !ev.shiftKey) {
        dismiss();
        return;
      }
      if (ev.key === "Tab" && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        if (isPopupVisible(doc)) {
          dismiss();
          return;
        }
        ev.preventDefault?.();
        ev.stopPropagation?.();
        acceptChunk(activeSuggestion);
        return;
      }
      if (ev.key === "ArrowRight" && (ev.altKey || ev.ctrlKey) && !ev.shiftKey && !ev.metaKey) {
        if (isPopupVisible(doc)) {
          dismiss();
          return;
        }
        const chunk = computeNextWordChunk(activeSuggestion);
        if (chunk) {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          acceptChunk(chunk);
        }
        return;
      }
      if (ev.key === "ArrowLeft" || ev.key === "ArrowUp" || ev.key === "ArrowDown" || ev.key === "Home") {
        dismiss();
      }
    }

    function onBlur() {
      dismiss();
    }

    function onScroll() {
      if (activeSuggestion) hideOverlay();
    }

    if (doc && typeof doc.addEventListener === "function") {
      doc.addEventListener("input", onInput, true);
      doc.addEventListener("keydown", onKeyDown, true);
      doc.addEventListener("blur", onBlur, true);
      doc.addEventListener("scroll", onScroll, true);
    }

    return {
      dismiss,
      getState() {
        return {
          active: Boolean(activeSuggestion),
          prefix: activePrefix,
          suggestion: activeSuggestion,
          cacheSize: cache.size,
        };
      },
      destroy() {
        destroyed = true;
        dismiss();
        if (doc && typeof doc.removeEventListener === "function") {
          doc.removeEventListener("input", onInput, true);
          doc.removeEventListener("keydown", onKeyDown, true);
          doc.removeEventListener("blur", onBlur, true);
          doc.removeEventListener("scroll", onScroll, true);
        }
        if (overlayEl && typeof overlayEl.remove === "function") {
          overlayEl.remove();
        }
        overlayEl = null;
      },
    };
  }

  const exported = {
    createTabAutocomplete,
    computeNextWordChunk,
    reconcileTypedPrefix,
  };

  if (typeof window !== "undefined") {
    window.__agyTabAutocomplete = exported;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})();
