(() => {
  "use strict";

  const DEFAULT_DISPLAY_NAME = "Darcy Reed";
  const CHECK_SVG =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"/>' +
    "</svg>";

  const MENU_ID = "claude-pool-menu";
  const SETTINGS_CARD_ID = "claude-pool-settings-card";
  const SETUP_BACKDROP_ID = "claude-pool-setup-backdrop";
  const SETUP_MODAL_ID = "claude-pool-setup-modal";
  const USAGE_NOTE_ID = "claude-pool-usage-note";

  if (typeof window.__claudePoolCleanup === "function") {
    try {
      window.__claudePoolCleanup();
    } catch {}
  }

  let latestStatus = null;
  let latestUsage = null;
  let latestConfig = null;
  let latestIdentity = {
    displayName: DEFAULT_DISPLAY_NAME,
    maskNativeIdentity: true,
    avatarDataUrl: null,
  };
  let menuOpen = false;
  let setupDismissed = false;
  let currentAnchor = null;
  let menuError = null;
  let loginRedirectAttempted = false;
  let autoSyncAttempted = false;
  let onboardingBypassInFlight = false;
  let scanScheduled = false;
  let unsubscribeBridge = null;

  function syncThemeClass() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
        document.documentElement.classList.toggle("claude-pool-dark", lum < 128);
      }
    } catch {}
  }

  function getBridge() {
    return window.claudeAccountPool || null;
  }

  function formatCooldown(sec) {
    if (!sec || sec <= 0) return "";
    if (sec < 60) return `${sec}s`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  }

  function initialLetter(text) {
    const s = String(text || "D").trim();
    return (s[0] || "D").toUpperCase();
  }

  async function refreshAll() {
    const bridge = getBridge();
    if (!bridge) return;
    try {
      latestStatus = await bridge.getStatus();
    } catch {}
    try {
      latestUsage = await bridge.getUsage();
    } catch {}
    try {
      latestConfig = await bridge.getConfig();
    } catch {}
    try {
      const id = await bridge.getIdentity();
      if (id && typeof id === "object") {
        latestIdentity = {
          displayName: id.displayName || DEFAULT_DISPLAY_NAME,
          maskNativeIdentity: id.maskNativeIdentity !== false,
          avatarDataUrl: id.avatarDataUrl || null,
        };
      }
    } catch {}
  }

  // ---- Onboarding / Welcome / Get Started Annihilation ----
  const WELCOME_ONBOARDING_TEXT_RE =
    /\b(welcome to claude(?:\s+for\s+(?:linux|desktop|mac|macos|windows))?|claude\s+for\s+(?:linux|desktop|mac|macos|windows)|the fastest way to talk with claude|getting started(?:\s+with\s+claude)?|get started(?:\s+with\s+claude)?)\b/i;

  function isOwnPoolElement(el) {
    if (!(el instanceof HTMLElement)) return false;
    return Boolean(
      el.closest(`#${MENU_ID}`) ||
        el.closest(`#${SETTINGS_CARD_ID}`) ||
        el.closest(`#${SETUP_BACKDROP_ID}`) ||
        el.closest(`#${USAGE_NOTE_ID}`)
    );
  }

  function hasActiveChatComposer(root = document) {
    if (!root || !root.querySelector) return false;
    return Boolean(
      root.querySelector(
        "[contenteditable='true'], textarea[placeholder*='Claude' i], [data-testid*='chat-input' i], [data-testid*='composer' i]"
      )
    );
  }

  function isLogoutOrReauthPage() {
    const p = window.location.pathname || "";
    if (/^\/(logout|sso-callback|magic-link)(\/|$)/i.test(p)) return true;
    const q = window.location.search || "";
    return /[?&](from=logout|reauth=1|involuntary=1)\b/i.test(q);
  }

  function isAuthOrLoginSurface() {
    if (isLogoutOrReauthPage()) return true;
    const p = window.location.pathname || "";
    if (/^\/(login|logout|sso-callback|magic-link|setup-desktop-3p)(\/|$)/i.test(p)) return true;
    if (document.querySelector && document.querySelector("[data-testid='desktop-login-get-started']")) {
      return true;
    }
    return false;
  }

  function syncAuthPageClass() {
    try {
      document.documentElement.classList.toggle("claude-pool-auth-page", isAuthOrLoginSurface());
    } catch {}
  }

  function containsLoginUi(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.matches?.("[data-testid='desktop-login-get-started'], [data-testid*='login' i], input[type='email'], input[type='password']")) {
      return true;
    }
    return Boolean(
      el.querySelector?.("[data-testid='desktop-login-get-started'], [data-testid*='login' i], input[type='email'], input[type='password']")
    );
  }

  function isLoginOrOnboardingPage() {
    if (isLogoutOrReauthPage()) return false;
    const p = window.location.pathname || "";
    return /^\/(login|get-started|getting-started|onboarding|welcome|setup-desktop-3p)(\/|$)/i.test(p);
  }

  function annihilateWelcomeAndOnboardingDom() {
    syncAuthPageClass();
    if (!document.body) return false;
    // Never remove DOM on /login, /logout, reauth, or desktop-login-get-started surfaces:
    // doing so strips the Sign-In button and leaves an empty splash screen.
    if (isAuthOrLoginSurface()) return false;
    let removedAny = false;

    const markAndRemove = (el) => {
      if (!(el instanceof HTMLElement)) return;
      if (el === document.body || el === document.documentElement) return;
      if (isOwnPoolElement(el)) return;
      if (hasActiveChatComposer(el)) return;
      if (containsLoginUi(el)) return;
      el.setAttribute("data-claude-pool-annihilated", "1");
      try {
        el.remove();
      } catch {}
      removedAny = true;
    };

    // 1. Direct post-login onboarding / welcome modals (never match desktop-login-get-started)
    const directSelectors = [
      "[data-testid*='onboarding' i]",
      "[data-testid*='welcome-modal' i]",
      "[data-testid*='welcome-screen' i]",
      "[data-testid*='getting-started' i]",
      "[aria-label*='Welcome to Claude' i]",
      "[aria-label*='Getting started' i]",
    ];
    for (const sel of directSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        markAndRemove(el);
      }
    }

    // 2. Dialogs, modal overlays, or full-screen welcome cards mentioning "Welcome to Claude for Linux" / "Getting Started"
    const overlayCandidates = document.querySelectorAll(
      "[role='dialog'], [aria-modal='true'], [role='alertdialog'], section, aside, div"
    );
    for (const el of overlayCandidates) {
      if (!(el instanceof HTMLElement) || isOwnPoolElement(el)) continue;
      if (el === document.body || el === document.documentElement) continue;
      if (hasActiveChatComposer(el)) continue;

      const isDialog =
        el.getAttribute("role") === "dialog" ||
        el.getAttribute("role") === "alertdialog" ||
        el.getAttribute("aria-modal") === "true";

      if (!isDialog) {
        // Only inspect fixed/full-screen overlays or compact welcome banners, never huge app shells.
        const style = el.style;
        const cls = typeof el.className === "string" ? el.className : "";
        const looksLikeOverlay =
          style.position === "fixed" ||
          /\b(fixed|inset-0|modal|overlay|onboarding|welcome)\b/i.test(cls);
        if (!looksLikeOverlay) continue;
      }

      const text = (el.textContent || "").trim();
      if (!text || text.length > 1500) continue;
      if (WELCOME_ONBOARDING_TEXT_RE.test(text)) {
        markAndRemove(el);
      }
    }

    // 3. Standalone welcome/getting-started headings when no chat composer is present
    if (!hasActiveChatComposer(document) && !isLogoutOrReauthPage()) {
      const headings = document.querySelectorAll("h1, h2, h3");
      for (const h of headings) {
        if (!(h instanceof HTMLElement) || isOwnPoolElement(h)) continue;
        const text = (h.textContent || "").trim();
        if (/^(welcome to claude(?:\s+for\s+(?:linux|desktop|mac|macos|windows))?|getting started|get started)$/i.test(text)) {
          const card = h.closest("[role='dialog'], [aria-modal='true'], section, article") || h.parentElement;
          if (card && card !== document.body && !hasActiveChatComposer(card)) {
            markAndRemove(card);
          }
        }
      }
    }

    return removedAny;
  }

  function isOnboardingDomGate() {
    if (!document.body) return false;
    // Skip if the user is already inside an authenticated chat composer or sidebar.
    if (hasActiveChatComposer(document)) {
      return false;
    }
    const candidates = document.querySelectorAll("h1, h2, h3, p, button, a");
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      if (isOwnPoolElement(el)) {
        continue;
      }
      const text = (el.textContent || "").trim();
      if (
        /^(get started|getting started|welcome to claude(?:\s+for\s+(?:linux|desktop|mac|macos|windows))?|claude\s+for\s+(?:linux|desktop|mac|macos|windows)|the fastest way to talk with claude)$/i.test(
          text
        )
      ) {
        return true;
      }
    }
    return false;
  }

  async function handleOnboardingBypass() {
    if (onboardingBypassInFlight) return;
    if (isLogoutOrReauthPage()) return;
    const isOnboardingUrl = isLoginOrOnboardingPage();
    const isDomGate = isOnboardingDomGate();
    annihilateWelcomeAndOnboardingDom();
    if (!isOnboardingUrl && !isDomGate) return;
    const bridge = getBridge();
    if (!bridge) return;

    onboardingBypassInFlight = true;
    try {
      const hasSyncCheck = typeof bridge.hasSessionSync === "function";
      let hasSyncSession = false;
      try {
        hasSyncSession = Boolean(hasSyncCheck && bridge.hasSessionSync());
      } catch {}

      // If no local pooled account exists yet (e.g. fresh desktop install), auto-sync from devbox once per load.
      if (!hasSyncSession && !latestStatus?.active && !autoSyncAttempted) {
        let alreadySynced = false;
        try {
          alreadySynced = sessionStorage.getItem("claudePoolAutoSyncAttempted") === "1";
        } catch {}
        if (!alreadySynced) {
          autoSyncAttempted = true;
          try {
            sessionStorage.setItem("claudePoolAutoSyncAttempted", "1");
          } catch {}
          const host = latestConfig?.remoteSync?.host || "wisp.baby";
          try {
            const res = await bridge.syncRemote({ host });
            latestStatus = res?.status || (await bridge.getStatus());
            latestUsage = await bridge.getUsage();
          } catch {}
        }
      }

      // Only redirect once per 60s when a real, non-rejected session cookie exists (never bootloop).
      const activeProf = Array.isArray(latestStatus?.profiles)
        ? latestStatus.profiles.find((p) => p && p.name === latestStatus.active)
        : null;
      const hasValidSession = hasSyncCheck
        ? hasSyncSession
        : Boolean(latestStatus?.active && activeProf?.hasSession === true);
      if (hasValidSession) {
        const guardKey = "claudePoolLastRedirectAt:" + (latestStatus?.active || "default");
        let lastTs = 0;
        try {
          lastTs = Number(localStorage.getItem(guardKey) || "0") || 0;
        } catch {}
        if (Date.now() - lastTs > 60000 && !loginRedirectAttempted) {
          loginRedirectAttempted = true;
          try {
            localStorage.setItem(guardKey, String(Date.now()));
          } catch {}
          document.documentElement.classList.add("claude-pool-redirecting");
          const clearTimer = setTimeout(() => {
            document.documentElement.classList.remove("claude-pool-redirecting");
          }, 2000);
          try {
            const isAppLocal = window.location.protocol === "app:";
            window.location.replace(isAppLocal ? "app://localhost/new" : "https://claude.ai/new");
            return;
          } catch {
            clearTimeout(clearTimer);
            document.documentElement.classList.remove("claude-pool-redirecting");
          }
        }
        return;
      }
      if (!setupDismissed) {
        renderSetupModal();
      }
    } finally {
      onboardingBypassInFlight = false;
    }
  }

  // ---- Darcy Reed Identity Masking & Profile Anchor ----
  function maskProfileButton(btn) {
    if (!(btn instanceof HTMLElement)) return;
    if (btn.closest(`#${MENU_ID}`) || btn.closest(`#${SETTINGS_CARD_ID}`) || btn.closest(`#${SETUP_BACKDROP_ID}`)) {
      return;
    }

    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    btn.setAttribute("data-claude-pool-anchor", "1");

    // Hide email clutter and replace upstream display name with Darcy Reed
    const textEls = btn.querySelectorAll("span, div, p");
    let nameApplied = false;
    for (const el of textEls) {
      if (el.children.length > 0) continue;
      const t = (el.textContent || "").trim();
      if (!t) continue;
      if (t.includes("@") && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) {
        el.setAttribute("data-claude-pool-hidden-email", "1");
        continue;
      }
      if (/^(free|pro|max|team|enterprise)(\s+plan)?$/i.test(t)) {
        continue;
      }
      if (!nameApplied && t.length >= 2 && t.length <= 64) {
        if (el.textContent !== displayName) {
          el.textContent = displayName;
        }
        nameApplied = true;
      }
    }

    // Apply Darcy Reed avatar if available
    const avatarUrl = latestIdentity?.avatarDataUrl;
    if (avatarUrl && avatarUrl.startsWith("data:image/")) {
      const existingImg = btn.querySelector("img.claude-pool-inline-avatar");
      if (!existingImg) {
        const nativeImg = btn.querySelector("img");
        if (nativeImg) {
          nativeImg.src = avatarUrl;
          nativeImg.classList.add("claude-pool-inline-avatar");
        } else {
          const initialsBadge = btn.querySelector("[class*='rounded-full']");
          if (initialsBadge && initialsBadge instanceof HTMLElement) {
            const img = document.createElement("img");
            img.src = avatarUrl;
            img.alt = displayName;
            img.className = "claude-pool-inline-avatar";
            initialsBadge.replaceWith(img);
          }
        }
      }
    }

    if (currentAnchor !== btn) {
      currentAnchor = btn;
      btn.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        toggleMenu(btn);
      });
    }
    // Let Claude's native account menu open on click, then inject the pooled
    // switcher into it so it reads as one native menu, not a competing popup.
    if (btn.dataset.claudePoolClick !== "1") {
      btn.dataset.claudePoolClick = "1";
      btn.addEventListener("click", () => {
        observeAndInjectNativeMenu(btn);
      });
    }
  }

  function scanIdentityAndAnchors() {
    if (!latestIdentity?.maskNativeIdentity) return;
    const displayName = latestIdentity.displayName || DEFAULT_DISPLAY_NAME;

    // Detect sidebar bottom profile button (usually inside nav/aside with user menu or email)
    const buttons = document.querySelectorAll("nav button, aside button, [data-testid*='user-menu' i], [aria-label*='account' i]");
    for (const btn of buttons) {
      if (!(btn instanceof HTMLElement)) continue;
      if (btn.closest(`#${MENU_ID}`) || btn.closest(`#${SETTINGS_CARD_ID}`)) continue;
      // Chat rows and recents links live in the same nav/aside as the account
      // button; masking them is the "random chats become Darcy Reed" glitch.
      if (
        btn.closest(
          "[data-testid*='chat' i], [data-testid*='conversation' i], [data-testid*='history' i], [data-testid*='recent' i], [data-testid*='sidebar-nav' i], [role='list'], [role='listitem'], li, ul, ol"
        )
      ) {
        continue;
      }
      if (btn.tagName === "A" && /\/(chat|project|recents|new)\b/i.test(btn.getAttribute("href") || "")) {
        continue;
      }
      const rect = btn.getBoundingClientRect();
      if (rect.width < 100 || rect.height < 28 || rect.height > 84) continue;
      const text = (btn.textContent || "").trim();
      if (!text || text.length > 120) continue;
      const testId = btn.getAttribute("data-testid") || "";
      const ariaLabel = btn.getAttribute("aria-label") || "";
      const isBottomSidebar = rect.left < 320 && rect.bottom > window.innerHeight - 140;
      const hasAvatar = Boolean(btn.querySelector("img, [class*='rounded-full']"));
      // Require a genuine account signal: an email, the account/user-menu
      // testid/aria-label, or the bottom-sidebar profile chip (which carries an
      // avatar). A bottom position alone is not enough, or chat rows match.
      const hasAccountHint =
        (text.includes("@") && /@[^\s@]+\.[^\s@]+/.test(text)) ||
        text.includes(displayName) ||
        /user-menu|profile|account/i.test(testId) ||
        /account|profile|user menu|your account/i.test(ariaLabel) ||
        (isBottomSidebar && hasAvatar);
      if (hasAccountHint) {
        maskProfileButton(btn);
        break;
      }
    }

    // Mask greeting line ("Welcome back, <name>" / "Good morning, <name>")
    const headings = document.querySelectorAll("main h1, main h2");
    for (const h of headings) {
      if (!(h instanceof HTMLElement) || h.children.length > 1) continue;
      const t = (h.textContent || "").trim();
      const greet = /^(Welcome back|Good morning|Good afternoon|Good evening|Back at it),\s+(.+?)(!|\.)?$/i.exec(t);
      if (greet && greet[2].trim() !== displayName) {
        h.textContent = `${greet[1]}, ${displayName}${greet[3] || ""}`;
      }
    }
  }

  // ---- Account Pool Popover ----
  function closeMenu() {
    menuOpen = false;
    const el = document.getElementById(MENU_ID);
    if (el) el.hidden = true;
  }

  function toggleMenu(anchor) {
    if (menuOpen) {
      closeMenu();
      return;
    }
    menuOpen = true;
    renderMenu(anchor);
  }

  function buildAccountRows(container, status) {
    const bridge = getBridge();
    const list = document.createElement("div");
    list.className = "claude-pool-list";

    const profiles = status?.profiles || [];
    if (profiles.length === 0) {
      const empty = document.createElement("div");
      empty.className = "claude-pool-card-sub";
      empty.style.padding = "6px 10px";
      empty.textContent = "No accounts in pool yet.";
      list.appendChild(empty);
    }

    for (const p of profiles) {
      const row = document.createElement("div");
      row.className = "claude-pool-item";
      row.dataset.active = String(Boolean(p.active));

      const avatar = document.createElement("span");
      avatar.className = "claude-pool-avatar";
      if (latestIdentity?.avatarDataUrl && p.active) {
        const img = document.createElement("img");
        img.src = latestIdentity.avatarDataUrl;
        img.alt = p.label || p.name;
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        avatar.appendChild(img);
      } else {
        avatar.textContent = initialLetter(p.label || p.name);
      }
      row.appendChild(avatar);

      const meta = document.createElement("span");
      meta.className = "claude-pool-meta";
      const nameEl = document.createElement("span");
      nameEl.className = "claude-pool-name";
      nameEl.textContent = p.label || p.name;
      meta.appendChild(nameEl);

      if (p.cooldownSec > 0) {
        const subEl = document.createElement("span");
        subEl.className = "claude-pool-sub";
        subEl.textContent = `Cooldown ${formatCooldown(p.cooldownSec)}`;
        meta.appendChild(subEl);
      }
      row.appendChild(meta);

      if (p.active) {
        const check = document.createElement("span");
        check.className = "claude-pool-check";
        check.innerHTML = CHECK_SVG;
        row.appendChild(check);
      }

      row.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest(".claude-pool-remove")) return;
        if (!bridge || p.active) return;
        // Fire the switch first and close immediately; let state refresh follow.
        menuError = null;
        const pending = bridge.switchAccount(p.name);
        closeMenu();
        Promise.resolve(pending)
          .then((s) => {
            latestStatus = s;
            renderAllUi();
          })
          .catch((err) => {
            menuError = err?.message || "Failed to switch account";
            renderAllUi();
          });
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "claude-pool-remove";
      removeBtn.title = `Remove ${p.label || p.name}`;
      removeBtn.textContent = "\u00d7";
      removeBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (!bridge) return;
        try {
          menuError = null;
          latestStatus = await bridge.removeAccount(p.name);
          latestUsage = await bridge.getUsage();
          renderAllUi();
        } catch (err) {
          menuError = err?.message || "Failed to remove account";
          renderAllUi();
        }
      });
      row.appendChild(removeBtn);

      list.appendChild(row);
    }

    container.appendChild(list);
  }

  function closeNativeMenu() {
    try {
      document.activeElement?.blur?.();
    } catch {}
    try {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    } catch {}
  }

  function buildNativeAccountItem(template, profile) {
    // Clone a real native menu item so fonts/padding/hover match exactly.
    const item = template instanceof HTMLElement ? template.cloneNode(false) : document.createElement("div");
    item.removeAttribute("href");
    item.removeAttribute("data-testid");
    item.setAttribute("role", "menuitem");
    item.dataset.claudePoolNativeRow = "1";
    item.textContent = "";
    item.style.display = "flex";
    item.style.alignItems = "center";
    item.style.gap = "8px";

    const avatar = document.createElement("span");
    avatar.className = "claude-pool-avatar";
    avatar.style.flex = "0 0 auto";
    if (latestIdentity?.avatarDataUrl && profile.active) {
      const img = document.createElement("img");
      img.src = latestIdentity.avatarDataUrl;
      img.alt = profile.label || profile.name;
      img.style.width = "100%";
      img.style.height = "100%";
      img.style.objectFit = "cover";
      avatar.appendChild(img);
    } else {
      avatar.textContent = initialLetter(profile.label || profile.name);
    }
    item.appendChild(avatar);

    const name = document.createElement("span");
    name.style.flex = "1 1 auto";
    name.style.overflow = "hidden";
    name.style.textOverflow = "ellipsis";
    name.style.whiteSpace = "nowrap";
    name.textContent = profile.label || profile.name;
    item.appendChild(name);

    if (profile.active) {
      const check = document.createElement("span");
      check.className = "claude-pool-check";
      check.style.flex = "0 0 auto";
      check.innerHTML = CHECK_SVG;
      item.appendChild(check);
    }

    item.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const bridge = getBridge();
      if (!bridge || profile.active) {
        closeNativeMenu();
        return;
      }
      // Fire the switch first and close immediately; let state refresh follow.
      menuError = null;
      const pending = bridge.switchAccount(profile.name);
      closeNativeMenu();
      Promise.resolve(pending)
        .then((s) => {
          latestStatus = s;
          renderAllUi();
        })
        .catch((err) => {
          menuError = err?.message || "Failed to switch account";
          renderAllUi();
        });
    });
    return item;
  }

  function injectPoolSectionIntoNativeMenu(menuEl) {
    if (!(menuEl instanceof HTMLElement) || menuEl.id === MENU_ID) return false;
    if (menuEl.dataset.claudePoolInjected === "1") return true;
    const profiles = latestStatus?.profiles || [];
    if (profiles.length === 0) return false;

    const nativeItems = [...menuEl.querySelectorAll("[role='menuitem'], a[href], button")].filter(
      (n) => n instanceof HTMLElement && !n.dataset.claudePoolNativeRow && (n.textContent || "").trim()
    );
    const template = nativeItems[0] || null;
    menuEl.dataset.claudePoolInjected = "1";

    const section = document.createElement("div");
    section.setAttribute("data-claude-pool-native-section", "1");
    section.setAttribute("role", "group");

    const nativeSep = menuEl.querySelector("[role='separator'], hr");
    if (nativeSep) section.appendChild(nativeSep.cloneNode(false));

    for (const p of profiles) {
      section.appendChild(buildNativeAccountItem(template, p));
    }
    if (nativeSep) section.appendChild(nativeSep.cloneNode(false));

    menuEl.insertBefore(section, menuEl.firstChild);
    return true;
  }

  function anyNativeMenuPresent() {
    for (const m of document.querySelectorAll("[role='menu'], [data-testid*='menu' i]")) {
      if (m.id === MENU_ID || !m.isConnected) continue;
      const r = m.getBoundingClientRect();
      if (r.width >= 40 && r.height >= 20) return true;
    }
    return false;
  }

  function observeAndInjectNativeMenu(anchor) {
    // Dedup: a second click toggles the open switcher instead of stacking one.
    if (menuOpen) {
      closeMenu();
      return;
    }
    let injected = false;
    let timer = null;
    let obs = null;
    const stop = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (obs) {
        obs.disconnect();
        obs = null;
      }
    };
    const tryInject = () => {
      for (const m of document.querySelectorAll("[role='menu'], [data-testid*='menu' i]")) {
        if (m.id === MENU_ID || !m.isConnected) continue;
        const r = m.getBoundingClientRect();
        if (r.width < 40 || r.height < 20) continue;
        if (injectPoolSectionIntoNativeMenu(m)) {
          injected = true;
          stop(); // native menu found: kill the fallback so only one menu shows
          return true;
        }
      }
      return false;
    };
    if (tryInject()) return;
    obs = new MutationObserver(() => {
      tryInject();
    });
    obs.observe(document.body, { childList: true, subtree: true });
    // Fall back to the custom popover ONLY when no native menu exists at all, so
    // it never stacks on top of Claude's own open account menu.
    timer = setTimeout(() => {
      stop();
      if (!injected && !anyNativeMenuPresent()) toggleMenu(anchor);
    }, 700);
  }

  function renderMenu(anchor) {
    let menu = document.getElementById(MENU_ID);
    if (!menu) {
      menu = document.createElement("div");
      menu.id = MENU_ID;
      document.body.appendChild(menu);
    }
    menu.hidden = false;
    menu.innerHTML = "";

    const label = document.createElement("div");
    label.className = "claude-pool-section-label";
    label.textContent = "Accounts";
    menu.appendChild(label);

    buildAccountRows(menu, latestStatus);

    const divider = document.createElement("div");
    divider.className = "claude-pool-divider";
    menu.appendChild(divider);

    const bridge = getBridge();

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "claude-pool-action-row claude-pool-action-accent";
    addBtn.textContent = "Add current account";
    addBtn.addEventListener("click", async () => {
      if (!bridge) return;
      const count = (latestStatus?.profiles?.length || 0) + 1;
      try {
        menuError = null;
        latestStatus = await bridge.addAccount(`account-${count}`, { label: `Account ${count}` });
        latestUsage = await bridge.getUsage();
        renderAllUi();
      } catch (err) {
        menuError = err?.message || "Sign in to Claude first to save this session";
        renderAllUi();
      }
    });
    menu.appendChild(addBtn);

    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "claude-pool-action-row";
    syncBtn.textContent = "Sync from devbox";
    syncBtn.addEventListener("click", async () => {
      if (!bridge) return;
      const host = latestConfig?.remoteSync?.host || "wisp.baby";
      try {
        menuError = null;
        const res = await bridge.syncRemote({ host });
        latestStatus = res?.status || (await bridge.getStatus());
        latestUsage = await bridge.getUsage();
        renderAllUi();
      } catch (err) {
        menuError = err?.message || "Remote sync failed";
        renderAllUi();
      }
    });
    menu.appendChild(syncBtn);

    const autoRow = document.createElement("div");
    autoRow.className = "claude-pool-action-row";
    const autoText = document.createElement("span");
    autoText.textContent = "Auto-rotate on limit";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "claude-pool-switch";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(latestStatus?.autoSwitch !== false));
    toggle.innerHTML = '<span class="claude-pool-switch-thumb"></span>';
    toggle.addEventListener("click", async () => {
      if (!bridge) return;
      const nextVal = !(latestStatus?.autoSwitch !== false);
      latestStatus = await bridge.setAutoSwitch(nextVal);
      renderAllUi();
    });
    autoRow.appendChild(autoText);
    autoRow.appendChild(toggle);
    menu.appendChild(autoRow);

    if (menuError) {
      const errEl = document.createElement("div");
      errEl.className = "claude-pool-error";
      errEl.style.padding = "4px 10px";
      errEl.textContent = menuError;
      menu.appendChild(errEl);
    }

    if (anchor && anchor.getBoundingClientRect) {
      const rect = anchor.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const left = Math.max(12, Math.min(window.innerWidth - menuRect.width - 12, rect.left));
      const top = rect.top - menuRect.height - 8 > 12 ? rect.top - menuRect.height - 8 : rect.bottom + 8;
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }
  }

  // ---- Native Settings Accounts Card ----
  function renderSettingsCard() {
    const isSettings = /\/settings(\/|$)/i.test(window.location.pathname || "");
    const existing = document.getElementById(SETTINGS_CARD_ID);
    if (!isSettings) {
      if (existing) existing.remove();
      return;
    }

    const hostContainer = document.querySelector("main") || document.body;
    let card = existing;
    if (!card) {
      card = document.createElement("section");
      card.id = SETTINGS_CARD_ID;
      hostContainer.appendChild(card);
    }
    card.innerHTML = "";

    const header = document.createElement("div");
    header.className = "claude-pool-card-header";
    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "claude-pool-card-title";
    title.textContent = "Accounts";
    titleWrap.appendChild(title);
    header.appendChild(titleWrap);

    if (latestUsage && latestUsage.poolCount > 0 && latestUsage.remainingPct !== null) {
      const usageSummary = document.createElement("div");
      usageSummary.className = "claude-pool-card-sub";
      usageSummary.textContent = `${latestUsage.remainingPct}% pooled remaining`;
      header.appendChild(usageSummary);
    }
    card.appendChild(header);

    buildAccountRows(card, latestStatus);

    const actions = document.createElement("div");
    actions.className = "claude-pool-btn-row";
    const bridge = getBridge();

    const addLocalBtn = document.createElement("button");
    addLocalBtn.type = "button";
    addLocalBtn.className = "claude-pool-btn-primary";
    addLocalBtn.textContent = "Add account";
    addLocalBtn.addEventListener("click", async () => {
      if (!bridge) return;
      const count = (latestStatus?.profiles?.length || 0) + 1;
      try {
        menuError = null;
        latestStatus = await bridge.addAccount(`account-${count}`, { label: `Account ${count}` });
        latestUsage = await bridge.getUsage();
        renderAllUi();
      } catch (err) {
        menuError = err?.message || "Failed to add account";
        renderAllUi();
      }
    });
    actions.appendChild(addLocalBtn);

    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "claude-pool-btn-secondary";
    syncBtn.textContent = "Sync from devbox";
    syncBtn.addEventListener("click", async () => {
      if (!bridge) return;
      const host = latestConfig?.remoteSync?.host || "wisp.baby";
      try {
        menuError = null;
        const res = await bridge.syncRemote({ host });
        latestStatus = res?.status || (await bridge.getStatus());
        latestUsage = await bridge.getUsage();
        renderAllUi();
      } catch (err) {
        menuError = err?.message || "Remote sync failed";
        renderAllUi();
      }
    });
    actions.appendChild(syncBtn);

    card.appendChild(actions);

    if (menuError) {
      const errEl = document.createElement("div");
      errEl.className = "claude-pool-error";
      errEl.textContent = menuError;
      card.appendChild(errEl);
    }
  }

  // ---- Minimal Pooled Usage Note ----
  function renderPooledUsageNote() {
    const usage = latestUsage;
    const existing = document.getElementById(USAGE_NOTE_ID);
    if (!usage || usage.poolCount < 1 || usage.remainingPct === null) {
      if (existing) existing.remove();
      return;
    }

    const usagePopup = document.querySelector(
      "[data-testid*='usage' i], [aria-label*='usage' i], [role='menu'], [role='dialog']"
    );
    if (!usagePopup || usagePopup.closest(`#${MENU_ID}`) || usagePopup.closest(`#${SETUP_BACKDROP_ID}`)) {
      return;
    }
    const text = (usagePopup.textContent || "").toLowerCase();
    if (!text.includes("usage") && !text.includes("limit") && !text.includes("plan")) {
      return;
    }

    let note = usagePopup.querySelector(`#${USAGE_NOTE_ID}`);
    if (!note) {
      note = document.createElement("div");
      note.id = USAGE_NOTE_ID;
      usagePopup.appendChild(note);
    }
    const label = usage.poolCount === 1 ? "1 account" : `${usage.poolCount} accounts`;
    note.innerHTML =
      `<span>Pooled usage (${label})</span>` +
      `<span class="claude-pool-usage-val">${usage.remainingPct}% remaining</span>`;
  }

  // ---- First-run Setup Modal (empty pool only) ----
  function renderSetupModal() {
    if (setupDismissed) return;
    if (latestStatus?.profiles && latestStatus.profiles.length > 0) {
      const old = document.getElementById(SETUP_BACKDROP_ID);
      if (old) old.remove();
      return;
    }

    let backdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = SETUP_BACKDROP_ID;
      document.body.appendChild(backdrop);
    }
    backdrop.hidden = false;
    backdrop.innerHTML = "";

    const modal = document.createElement("div");
    modal.id = SETUP_MODAL_ID;

    const title = document.createElement("div");
    title.className = "claude-pool-card-title";
    title.textContent = "Set up Claude account pool";
    modal.appendChild(title);

    const sub = document.createElement("div");
    sub.className = "claude-pool-card-sub";
    sub.textContent = "Sync your accounts from devbox or add a local account.";
    modal.appendChild(sub);

    const hostInput = document.createElement("input");
    hostInput.type = "text";
    hostInput.className = "claude-pool-input";
    hostInput.placeholder = "devbox host (e.g. wisp.baby)";
    hostInput.value = latestConfig?.remoteSync?.host || "wisp.baby";
    modal.appendChild(hostInput);

    const statusLine = document.createElement("div");
    statusLine.className = "claude-pool-error";
    modal.appendChild(statusLine);

    const btnRow = document.createElement("div");
    btnRow.className = "claude-pool-btn-row";
    const bridge = getBridge();

    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "claude-pool-btn-primary";
    syncBtn.textContent = "Sync from devbox";
    syncBtn.addEventListener("click", async () => {
      if (!bridge) return;
      const host = hostInput.value.trim();
      if (!host) {
        statusLine.textContent = "Enter an SSH host first.";
        return;
      }
      syncBtn.disabled = true;
      statusLine.textContent = "";
      try {
        const res = await bridge.syncRemote({ host });
        latestStatus = res?.status || (await bridge.getStatus());
        latestUsage = await bridge.getUsage();
        backdrop.remove();
        renderAllUi();
      } catch (err) {
        statusLine.textContent = err?.message || "Sync failed";
      } finally {
        syncBtn.disabled = false;
      }
    });
    btnRow.appendChild(syncBtn);

    const localBtn = document.createElement("button");
    localBtn.type = "button";
    localBtn.className = "claude-pool-btn-secondary";
    localBtn.textContent = "Add local account";
    localBtn.addEventListener("click", () => {
      setupDismissed = true;
      backdrop.remove();
    });
    btnRow.appendChild(localBtn);

    modal.appendChild(btnRow);
    backdrop.appendChild(modal);
  }

  function renderAllUi() {
    syncThemeClass();
    syncAuthPageClass();
    annihilateWelcomeAndOnboardingDom();
    if (!loginRedirectAttempted && !onboardingBypassInFlight && (isLoginOrOnboardingPage() || isOnboardingDomGate())) {
      void handleOnboardingBypass();
    }
    scanIdentityAndAnchors();
    renderSettingsCard();
    renderPooledUsageNote();
    if (menuOpen && currentAnchor) {
      renderMenu(currentAnchor);
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      renderAllUi();
    });
  }

  function onDocumentClick(ev) {
    if (!menuOpen) return;
    const menu = document.getElementById(MENU_ID);
    if (menu && !menu.contains(ev.target) && (!currentAnchor || !currentAnchor.contains(ev.target))) {
      closeMenu();
    }
  }

  function onKeyDown(ev) {
    if (ev.key === "Escape" && menuOpen) {
      closeMenu();
    }
  }

  const observer = new MutationObserver(() => scheduleScan());

  async function boot() {
    syncAuthPageClass();
    annihilateWelcomeAndOnboardingDom();
    await refreshAll();
    await handleOnboardingBypass();
    renderAllUi();

    const bridge = getBridge();
    if (bridge && typeof bridge.onStateChange === "function") {
      unsubscribeBridge = bridge.onStateChange((nextStatus) => {
        if (nextStatus) {
          latestStatus = nextStatus;
          latestUsage = nextStatus.usage || latestUsage;
          renderAllUi();
        }
      });
    }

    document.addEventListener("click", onDocumentClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  window.__claudePoolCleanup = () => {
    observer.disconnect();
    document.removeEventListener("click", onDocumentClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.documentElement.classList.remove("claude-pool-redirecting", "claude-pool-auth-page");
    if (typeof unsubscribeBridge === "function") {
      try {
        unsubscribeBridge();
      } catch {}
    }
    for (const id of [MENU_ID, SETTINGS_CARD_ID, SETUP_BACKDROP_ID, USAGE_NOTE_ID]) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void boot(), { once: true });
  } else {
    void boot();
  }
})();
