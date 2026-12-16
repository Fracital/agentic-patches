(() => {
  "use strict";

  const CHEVRON_SVG =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>' +
    "</svg>";

  const CHECK_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"/>' +
    "</svg>";

  const AVATAR_PALETTE = [
    "#1a73e8",
    "#0b8043",
    "#e37400",
    "#8e24aa",
    "#00897b",
    "#d81b60",
  ];

  // Clean up any prior injected listeners/nodes on live reload.
  if (typeof window.__agyPatchCleanup === "function") {
    try {
      window.__agyPatchCleanup();
    } catch {}
  }

  let latestStatus = null;
  let latestUsage = null;
  let usageFetchedAt = 0;
  let menuOpen = false;
  let currentAnchor = null;
  let switchingProfile = null;
  let menuError = null;
  let unsubscribeBridge = null;
  let scanScheduled = false;

  const MENU_ID = "agy-account-menu";
  const CHAT_NOTE_ID = "agy-chatbar-combined-note";

  function syncThemeClass() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
        document.documentElement.classList.toggle("agy-theme-dark", lum < 128);
      }
    } catch {}
  }

  // ---- Transparent Sticker Styling ----
  function isStickerImg(img) {
    if (!(img instanceof HTMLImageElement)) return false;
    const src = img.getAttribute("src") || "";
    const alt = (img.getAttribute("alt") || "").toLowerCase();
    return (
      /file_44861\d+\.gif/i.test(src) ||
      src.includes("NekoWaifu") ||
      src.includes("agentic-patches/stickers") ||
      alt.includes("sticker")
    );
  }

  function styleSticker(img) {
    if (!isStickerImg(img)) return;
    img.setAttribute("data-agy-sticker", "1");
    let node = img.parentElement;
    for (let depth = 0; node && depth < 4; depth += 1) {
      if (node.closest && node.closest(`#${MENU_ID}`)) break;
      const cls = String(node.className || "");
      const styleAttr = node.getAttribute("style") || "";
      if (
        cls.includes("bg-") ||
        cls.includes("rounded") ||
        cls.includes("border") ||
        styleAttr.includes("background")
      ) {
        node.style.background = "transparent";
        node.style.backgroundColor = "transparent";
        node.style.borderColor = "transparent";
        node.style.boxShadow = "none";
      }
      node = node.parentElement;
    }
  }

  function scanStickers(root = document) {
    const imgs = root.querySelectorAll ? root.querySelectorAll("img") : [];
    for (const img of imgs) {
      styleSticker(img);
    }
  }

  // ---- Avatar & Formatting Helpers ----
  function avatarColorFor(text) {
    let hash = 0;
    const s = String(text || "?");
    for (let i = 0; i < s.length; i += 1) {
      hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    }
    return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
  }

  function formatCooldown(sec) {
    if (!sec || sec <= 0) return "";
    if (sec < 60) return `${sec}s`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  }

  function formatPct(frac) {
    if (typeof frac !== "number" || !Number.isFinite(frac)) return "--";
    return `${Math.max(0, Math.min(100, Math.round(frac * 100)))}%`;
  }

  // ---- Bridge Data Loading ----
  async function refreshStatus() {
    const bridge = window.agyAccountBridge;
    if (!bridge || typeof bridge.getStatus !== "function") return null;
    try {
      latestStatus = await bridge.getStatus();
      return latestStatus;
    } catch {
      return null;
    }
  }

  async function refreshUsage(force = false) {
    const bridge = window.agyAccountBridge;
    if (!bridge || typeof bridge.getUsage !== "function") return null;
    if (!force && latestUsage && Date.now() - usageFetchedAt < 45_000) {
      return latestUsage;
    }
    try {
      latestUsage = await bridge.getUsage({ force });
      usageFetchedAt = Date.now();
      return latestUsage;
    } catch {
      return latestUsage;
    }
  }

  // ---- Native Google Account Row Detection ----
  function findNativeAccountAnchor(status) {
    if (!status || !Array.isArray(status.profiles) || status.profiles.length === 0) {
      return null;
    }
    const candidateEmails = new Set();
    if (status.activeEmail) candidateEmails.add(status.activeEmail.toLowerCase());
    for (const p of status.profiles) {
      if (p.email) candidateEmails.add(String(p.email).toLowerCase());
    }
    if (candidateEmails.size === 0) return null;

    // Prioritize visible Settings / Account rows displaying one of the discovered Google account emails.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let bestAnchor = null;
    let bestScore = -1;
    let node;

    while ((node = walker.nextNode())) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.closest(`#${MENU_ID}`) || node.closest(`#${CHAT_NOTE_ID}`)) continue;
      if (node.closest("pre, code, textarea, input")) continue;
      if (node.children.length > 6) continue;

      const text = (node.textContent || "").trim();
      if (!text || text.length > 160) continue;
      const lower = text.toLowerCase();

      let matchedEmail = false;
      for (const email of candidateEmails) {
        if (lower.includes(email)) {
          matchedEmail = true;
          break;
        }
      }
      if (!matchedEmail) continue;

      const rect = node.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 14 || rect.height > 120) continue;

      // Prefer a compact clickable/card row that wraps the account identity in Settings.
      const card =
        node.closest(
          "[role='button'], button, .settings-row, .account-row, [class*='account'], [class*='Account']"
        ) || node;

      if (card.closest(`#${MENU_ID}`) || card.closest("pre, code")) continue;
      const cardRect = card.getBoundingClientRect();
      if (cardRect.width < 80 || cardRect.height < 20 || cardRect.height > 120) continue;

      let score = 10;
      if (status.activeEmail && lower.includes(status.activeEmail.toLowerCase())) score += 20;
      if (card.closest("[class*='setting' i], [aria-label*='setting' i], [data-testid*='account' i]")) {
        score += 15;
      }
      if (text.length < 72) score += 5;

      if (score > bestScore) {
        bestScore = score;
        bestAnchor = card;
      }
    }

    return bestAnchor;
  }

  function decorateAnchor(anchor) {
    if (!anchor) return;
    if (currentAnchor && currentAnchor !== anchor) {
      cleanupAnchor(currentAnchor);
    }
    currentAnchor = anchor;
    if (anchor.getAttribute("data-agy-account-anchor") !== "1") {
      anchor.setAttribute("data-agy-account-anchor", "1");
      anchor.setAttribute("aria-haspopup", "menu");
      anchor.setAttribute("aria-expanded", menuOpen ? "true" : "false");
      if (!anchor.matches("button, a, [tabindex]")) {
        anchor.setAttribute("tabindex", "0");
      }
      anchor.addEventListener("click", onAnchorClick);
      anchor.addEventListener("keydown", onAnchorKeyDown);
    }

    if (!anchor.querySelector(".agy-native-chevron")) {
      const chev = document.createElement("span");
      chev.className = "agy-native-chevron";
      chev.setAttribute("aria-hidden", "true");
      chev.innerHTML = CHEVRON_SVG;
      anchor.appendChild(chev);
    }
  }

  function cleanupAnchor(anchor) {
    if (!anchor) return;
    anchor.removeAttribute("data-agy-account-anchor");
    anchor.removeAttribute("aria-haspopup");
    anchor.removeAttribute("aria-expanded");
    anchor.removeEventListener("click", onAnchorClick);
    anchor.removeEventListener("keydown", onAnchorKeyDown);
    const chev = anchor.querySelector(".agy-native-chevron");
    if (chev) chev.remove();
  }

  function onAnchorClick(ev) {
    if (!currentAnchor) return;
    // Allow explicit "Sign out" button inside the same card to perform sign-out when clicked directly.
    const btn = ev.target instanceof Element ? ev.target.closest("button") : null;
    if (btn && btn !== currentAnchor && /sign\s*out/i.test(btn.textContent || "")) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    toggleMenu();
  }

  function onAnchorKeyDown(ev) {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      ev.stopPropagation();
      toggleMenu();
    } else if (ev.key === "Escape" && menuOpen) {
      closeMenu();
    }
  }

  // ---- Material 3 Account Chooser Menu ----
  function getOrCreateMenu() {
    let menu = document.getElementById(MENU_ID);
    if (!menu) {
      menu = document.createElement("div");
      menu.id = MENU_ID;
      menu.setAttribute("role", "menu");
      menu.hidden = true;
      document.body.appendChild(menu);
    }
    return menu;
  }

  function positionMenu(menu, anchor) {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.min(320, Math.max(268, rect.width));
    menu.style.minWidth = `${Math.round(width)}px`;

    menu.hidden = false;
    const mRect = menu.getBoundingClientRect();

    let left = Math.min(rect.left, vw - mRect.width - 12);
    left = Math.max(12, left);
    let top = rect.bottom + 6;
    if (top + mRect.height > vh - 12 && rect.top - mRect.height - 6 > 12) {
      top = rect.top - mRect.height - 6;
    }
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(Math.max(12, top))}px`;
  }

  function renderMenu() {
    syncThemeClass();
    const menu = getOrCreateMenu();
    menu.innerHTML = "";

    const header = document.createElement("div");
    header.className = "agy-m3-section-label";
    header.textContent = "Google accounts";
    menu.appendChild(header);

    const list = document.createElement("div");
    list.className = "agy-m3-account-list";

    const profiles = latestStatus?.profiles || [];
    for (const profile of profiles) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "agy-m3-account-item";
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", profile.active ? "true" : "false");
      btn.setAttribute("data-active", profile.active ? "true" : "false");
      btn.disabled = !profile.hasCredentials || switchingProfile === profile.name;

      const label = profile.email || profile.name;
      const avatar = document.createElement("span");
      avatar.className = "agy-m3-avatar";
      avatar.style.backgroundColor = avatarColorFor(label);
      avatar.textContent = label.charAt(0).toUpperCase();

      const meta = document.createElement("div");
      meta.className = "agy-m3-account-meta";

      const emailEl = document.createElement("span");
      emailEl.className = "agy-m3-email";
      emailEl.textContent = profile.email || profile.name;
      meta.appendChild(emailEl);

      const subParts = [profile.name];
      if (!profile.hasCredentials) {
        subParts.push("not signed in");
      } else if (switchingProfile === profile.name) {
        subParts.push("switching...");
      } else if (profile.inCooldown) {
        subParts.push(`cooldown ${formatCooldown(profile.cooldownRemainingSec)}`);
      }
      const subEl = document.createElement("span");
      subEl.className = "agy-m3-sub";
      subEl.textContent = subParts.join(" · ");
      meta.appendChild(subEl);

      btn.appendChild(avatar);
      btn.appendChild(meta);

      if (profile.active) {
        const chk = document.createElement("span");
        chk.className = "agy-m3-check";
        chk.innerHTML = CHECK_SVG;
        btn.appendChild(chk);
      }

      btn.addEventListener("click", async () => {
        if (!window.agyAccountBridge?.switchProfile || profile.active) {
          closeMenu();
          return;
        }
        switchingProfile = profile.name;
        menuError = null;
        renderMenu();
        try {
          latestStatus = await window.agyAccountBridge.switchProfile(profile.name, {});
          usageFetchedAt = 0;
          closeMenu();
          scheduleDomScan();
        } catch (err) {
          menuError = err?.message || "Account switch failed";
        } finally {
          switchingProfile = null;
          if (menuOpen) renderMenu();
        }
      });

      list.appendChild(btn);
    }

    menu.appendChild(list);

    const divider = document.createElement("div");
    divider.className = "agy-m3-divider";
    menu.appendChild(divider);

    const autoRow = document.createElement("div");
    autoRow.className = "agy-m3-toggle-row";
    autoRow.setAttribute("role", "menuitemcheckbox");
    const autoOn = Boolean(latestStatus?.autoSwitch);
    autoRow.setAttribute("aria-checked", autoOn ? "true" : "false");

    const labelBox = document.createElement("div");
    labelBox.className = "agy-m3-toggle-label";
    const title = document.createElement("span");
    title.className = "agy-m3-toggle-title";
    title.textContent = "Auto-switch on limit";
    const hint = document.createElement("span");
    hint.className = "agy-m3-toggle-hint";
    hint.textContent = "Rotates accounts when quota hits 0%";
    labelBox.appendChild(title);
    labelBox.appendChild(hint);

    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "agy-m3-switch";
    switchBtn.setAttribute("role", "switch");
    switchBtn.setAttribute("aria-checked", autoOn ? "true" : "false");
    switchBtn.setAttribute("aria-label", "Auto-switch on limit");
    const thumb = document.createElement("span");
    thumb.className = "agy-m3-switch-thumb";
    switchBtn.appendChild(thumb);

    const toggleAuto = async (ev) => {
      ev.stopPropagation();
      if (!window.agyAccountBridge?.setAutoSwitch) return;
      try {
        latestStatus = await window.agyAccountBridge.setAutoSwitch(!latestStatus?.autoSwitch);
        renderMenu();
        scheduleDomScan();
      } catch (err) {
        menuError = err?.message || "Failed to update setting";
        renderMenu();
      }
    };

    autoRow.addEventListener("click", toggleAuto);
    switchBtn.addEventListener("click", toggleAuto);
    autoRow.appendChild(labelBox);
    autoRow.appendChild(switchBtn);
    menu.appendChild(autoRow);

    if (menuError) {
      const errEl = document.createElement("div");
      errEl.className = "agy-m3-error";
      errEl.textContent = menuError;
      menu.appendChild(errEl);
    }

    positionMenu(menu, currentAnchor);
  }

  function openMenu() {
    if (!currentAnchor) return;
    menuOpen = true;
    menuError = null;
    currentAnchor.setAttribute("aria-expanded", "true");
    renderMenu();
  }

  function closeMenu() {
    menuOpen = false;
    const menu = document.getElementById(MENU_ID);
    if (menu) menu.hidden = true;
    if (currentAnchor) currentAnchor.setAttribute("aria-expanded", "false");
  }

  function toggleMenu() {
    if (menuOpen) closeMenu();
    else {
      void refreshStatus().then(() => {
        if (currentAnchor) openMenu();
      });
    }
  }

  // ---- Chat Bar Floating Popup Combined Quota Line (NOT Settings) ----
  function isChatBarQuotaPopup(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.id === MENU_ID || el.closest(`#${MENU_ID}`)) return false;
    if (el.closest("[class*='setting' i], [aria-label*='setting' i]")) return false;
    const style = getComputedStyle(el);
    if (style.position !== "fixed" && style.position !== "absolute") return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 180 || rect.width > 560 || rect.height < 60 || rect.height > 540) return false;
    const vh = window.innerHeight || 800;
    // Chat bar popups open near the lower half / prompt composer region, never full-page dialogs.
    if (rect.bottom < vh * 0.35) return false;
    const txt = (el.textContent || "").toLowerCase();
    if (!txt.includes("quota") && !txt.includes("usage") && !txt.includes("model") && !txt.includes("reset")) {
      return false;
    }
    return true;
  }

  function attachChatBarCombinedNote() {
    if (!latestStatus || !Array.isArray(latestStatus.profiles)) return;
    const authed = latestStatus.profiles.filter((p) => p.hasCredentials);
    if (authed.length <= 1) return;

    const overlays = document.querySelectorAll("[role='dialog'], [role='menu'], [data-radix-popper-content-wrapper] > *, .popover, [class*='popover' i]");
    for (const el of overlays) {
      if (!isChatBarQuotaPopup(el)) continue;

      void refreshUsage(false);
      let note = el.querySelector(`#${CHAT_NOTE_ID}`);
      if (!note) {
        note = document.createElement("div");
        note.id = CHAT_NOTE_ID;
        el.appendChild(note);
      }

      let poolText = `Combined pool (${authed.length} accounts)`;
      const buckets = latestUsage?.mergedGroups?.[0]?.buckets;
      if (Array.isArray(buckets) && buckets.length > 0 && typeof buckets[0].combinedRemainingFraction === "number") {
        poolText = `Combined pool: ${formatPct(buckets[0].combinedRemainingFraction)} across ${authed.length} accounts`;
      }

      const modeText = latestStatus.autoSwitch ? "Auto-switch on" : latestStatus.activeProfile;
      note.innerHTML = "";
      const leftSpan = document.createElement("span");
      leftSpan.textContent = poolText;
      const rightSpan = document.createElement("span");
      rightSpan.className = "agy-chatbar-pill";
      rightSpan.textContent = modeText;
      note.appendChild(leftSpan);
      note.appendChild(rightSpan);
    }
  }

  // ---- Clean Removal of Legacy Panel Elements ----
  function removeLegacyPanels() {
    for (const oldId of ["agy-dual-usage-panel", "agy-account-trigger-pill", "agy-account-popover"]) {
      const el = document.getElementById(oldId);
      if (el) el.remove();
    }
  }

  function runDomPass() {
    removeLegacyPanels();
    syncThemeClass();
    scanStickers();
    const anchor = findNativeAccountAnchor(latestStatus);
    if (anchor) {
      decorateAnchor(anchor);
    } else if (currentAnchor && !document.contains(currentAnchor)) {
      currentAnchor = null;
      closeMenu();
    }
    attachChatBarCombinedNote();
  }

  function scheduleDomScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      runDomPass();
    });
  }

  function onGlobalPointerDown(ev) {
    if (!menuOpen) return;
    const menu = document.getElementById(MENU_ID);
    if (menu && menu.contains(ev.target)) return;
    if (currentAnchor && currentAnchor.contains(ev.target)) return;
    closeMenu();
  }

  function onGlobalKeyDown(ev) {
    if (ev.key === "Escape" && menuOpen) {
      closeMenu();
    }
  }

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.target instanceof HTMLElement && m.target.id === MENU_ID) continue;
      scheduleDomScan();
      break;
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  document.addEventListener("pointerdown", onGlobalPointerDown, true);
  document.addEventListener("keydown", onGlobalKeyDown, true);

  if (window.agyAccountBridge?.onStateChange) {
    unsubscribeBridge = window.agyAccountBridge.onStateChange((nextState) => {
      latestStatus = nextState;
      usageFetchedAt = 0;
      if (menuOpen) renderMenu();
      scheduleDomScan();
    });
  }

  void refreshStatus().then(() => {
    runDomPass();
  });

  window.__agyPatchCleanup = () => {
    observer.disconnect();
    document.removeEventListener("pointerdown", onGlobalPointerDown, true);
    document.removeEventListener("keydown", onGlobalKeyDown, true);
    if (unsubscribeBridge) {
      try {
        unsubscribeBridge();
      } catch {}
    }
    if (currentAnchor) cleanupAnchor(currentAnchor);
    const menu = document.getElementById(MENU_ID);
    if (menu) menu.remove();
    const note = document.getElementById(CHAT_NOTE_ID);
    if (note) note.remove();
  };
})();
