/*
 * Hotbox UI - Native John Book sidecar frontend.
 * Uses instant long-polling on /api/john-book/wait (falling back cleanly to
 * 1.5s polling) with ETag + per-section signature diffing so the DOM and HD
 * portrait avatars never flicker and inputs keep focus.
 */
(() => {
  const WAIT_TIMEOUT_MS = 15000;
  const WAIT_SAFETY_TIMEOUT_MS = 18000;
  const POLL_TIMEOUT_MS = 8000;
  const WATCHDOG_TIMEOUT_MS = 20000;
  const WATCHDOG_INTERVAL_MS = 2000;
  const LOOP_RESTART_DELAY_MS = 500;
  const FALLBACK_POLL_MS = 1500;
  const HIDDEN_POLL_MS = 4000;
  const WAIT_FAILURES_BEFORE_FALLBACK = 2;
  const WAIT_RETRY_EVERY = 20;
  const MAX_CONSECUTIVE_UNCHANGED_WAITS = 2;
  const MAX_CONSECUTIVE_FAST_UNCHANGED = 2;
  const SEAT_RE = /^[a-z0-9_-]{1,32}$/;
  const $ = (id) => document.getElementById(id);

  const rawSearch =
    (typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' &&
      window.__ANTIGRAVITY_SIDECAR_SEARCH__) ||
    location.search;
  const params = new URLSearchParams(rawSearch);

  const failedAvatars = new Set();

  const state = {
    convId: '',
    exists: false,
    etag: '',
    book: null,
    telemetry: null,
    swarmMembers: {},
    swarmHead: 0,
    swarmBoard: [],
    tab: 'overview',
    filter: 'all',
    busy: false,
    loaded: false,
    editingBlunt: false,
    isActive: false,
    seshBaseMs: 0,
    seshSyncedAt: 0,
    sigs: {
      header: '',
      blunt: '',
      graph: '',
      quickActions: '',
      telemetry: '',
      seats: '',
      composerSeats: '',
      targetBar: '',
      feed: '',
      notes: '',
      json: '',
    },
  };

  let activeLoopToken = 0;
  let activeAbort = null;
  let loopRunning = false;
  let pageUnloading = false;
  let restartTimer = null;
  let watchdogTimer = null;
  let lastPollSuccessAt = 0;
  let watchdogBaseAt = Date.now();
  let shortPollingUntilSuccess = false;
  let retryTimer = null;
  let retryResolve = null;
  let waitUnsupported = false;
  let consecutiveWaitFailures = 0;
  let consecutiveUnchangedWaits = 0;
  let consecutiveFastUnchanged = 0;
  let fallbackPollsSinceWaitCheck = 0;
  let seshTickTimer = null;
  let toastTimer = null;

  // ---------- theme sync (host CSS vars + prefers-color-scheme) ----------
  const darkMql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function syncScheme() {
    const rawBg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    let theme = darkMql && darkMql.matches ? 'dark' : 'light';
    if (rawBg) {
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background)';
      document.documentElement.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      const nums = (c.match(/[\d.]+/g) || []).map(Number);
      if (nums.length >= 3) {
        const scale = c.startsWith('color(') ? 1 : 255;
        const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        theme = lum < 0.5 ? 'dark' : 'light';
      }
    }
    if (document.documentElement.dataset.theme !== theme) {
      document.documentElement.dataset.theme = theme;
    }
    if (typeof smokeController !== 'undefined' && smokeController) {
      smokeController.setTheme(theme === 'dark');
    }
  }
  // Declare smokeController before initial syncScheme() call.
  let smokeController = null;
  syncScheme();
  new MutationObserver(() => syncScheme()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style'],
  });
  if (darkMql && darkMql.addEventListener) {
    darkMql.addEventListener('change', syncScheme);
  }

  // ---------- global image fallback (header joint icon + seat avatars) ----------
  document.addEventListener(
    'error',
    (e) => {
      const el = e.target;
      if (!el) return;
      if (el.id === 'header-icon') {
        if (!el.dataset.fb) {
          el.dataset.fb = '1';
          el.src = '/logo.svg';
        }
        return;
      }
      const seat =
        (el.dataset && el.dataset.avatarSeat) ||
        (typeof el.getAttribute === 'function' ? el.getAttribute('data-avatar-seat') : '');
      if (seat) {
        failedAvatars.add(seat);
        const tag = el.tagName ? el.tagName.toLowerCase() : '';
        if (tag === 'img') {
          el.classList.add('is-fallback');
        } else if (typeof el.remove === 'function') {
          el.remove();
        }
      }
    },
    true
  );

  // ---------- helpers ----------
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  const currentConvId = () => {
    const fromSidecar =
      typeof window.sidecar?.conversationId === 'string'
        ? window.sidecar.conversationId.trim()
        : '';
    if (fromSidecar) return fromSidecar;
    const fromParam = (params.get('conversationId') || '').trim();
    if (fromParam) return fromParam;
    return state.convId || '';
  };

  function resetRenderSigs() {
    for (const key of Object.keys(state.sigs)) {
      state.sigs[key] = '';
    }
  }

  function showToast(msg, isError = false) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.toggle('error', Boolean(isError));
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function setLive(ok, mode = 'live') {
    const el = $('live');
    const lbl = $('live-label');
    if (!el || !lbl) return;
    const isReconnecting = !ok && mode === 'reconnecting';
    el.classList.toggle('offline', !ok && !isReconnecting);
    el.classList.toggle('reconnecting', isReconnecting);
    if (!ok) {
      if (isReconnecting) {
        lbl.textContent = 'Reconnecting';
        el.title = 'Reconnecting...';
      } else {
        lbl.textContent = 'Offline';
        el.title = 'Offline, retrying...';
      }
      return;
    }
    lbl.textContent = 'Live';
    if (mode === 'fallback') {
      el.title = 'Polling every 1.5s';
    } else if (mode === 'hidden') {
      el.title = 'Background sync every 4s';
    } else {
      el.title = 'Instant live updates';
    }
  }

  function formatStatusLabel(status) {
    const s = String(status || 'grinding').trim().toLowerCase();
    if (s === 'grinding') return 'Grinding';
    if (s === 'proud') return 'Proud';
    if (s === 'shame') return 'Shame';
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Grinding';
  }

  function parseTimestampMs(v) {
    if (!v) return 0;
    if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
    const raw = String(v).trim();
    if (!raw) return 0;
    // board.jsonl stores local wall-clock timestamps as "YYYY-MM-DD HH:MM:SS".
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
      ? raw.replace(' ', 'T')
      : raw;
    const ms = new Date(iso).getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  function fmtTime(iso) {
    if (!iso) return '';
    const ms = parseTimestampMs(iso);
    if (!ms) return String(iso);
    const d = new Date(ms);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return timeStr;
    const dateStr = d.toLocaleDateString([], { month: 'numeric', day: 'numeric' });
    return `${dateStr} ${timeStr}`;
  }

  function fmtTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1000000) return `${(v / 1000000).toFixed(2)}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}K`;
    return String(Math.round(v));
  }

  function fmtInt(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function fmtDuration(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
    }
    if (mins > 0) {
      return `${mins}m ${String(secs).padStart(2, '0')}s`;
    }
    return `${secs}s`;
  }

  function fmtRelativeAge(msOrIso, nowMs = Date.now()) {
    const ts = parseTimestampMs(msOrIso);
    if (!ts) return '';
    const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
    if (diffSec < 3) return 'now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  }

  function computeLatestUpdateMs(book) {
    let latest = 0;
    const bump = (v) => {
      const ms = parseTimestampMs(v);
      if (ms > latest) latest = ms;
    };
    bump(book?.updatedAt);
    bump(book?.lastUpdatedAt);
    bump(state.telemetry?.lastActivityAt);
    for (const e of book?.entries || []) bump(e?.timestamp);
    for (const m of state.swarmBoard || []) bump(m?.time);
    for (const b of book?.dispatchedBuilders || []) bump(b?.timestamp);
    return latest || state.lastUpdateMs || 0;
  }

  function renderAgeSpan(ts) {
    const ms = parseTimestampMs(ts);
    if (!ms) return '';
    const age = fmtRelativeAge(ms);
    if (!age) return '';
    return `<span class="hb-age tabular" data-ts="${ms}" title="${esc(new Date(ms).toLocaleString())}">${esc(age)}</span>`;
  }

  function ensureHeaderUpdatedPill() {
    let pill = $('updated-age-pill');
    if (pill) return pill;
    const container = document.querySelector('.header-pills');
    if (!container) return null;
    pill = document.createElement('span');
    pill.id = 'updated-age-pill';
    pill.className = 'hdr-pill hdr-pill-age tabular';
    container.appendChild(pill);
    return pill;
  }

  function updateRelativeAgesDom() {
    const nowMs = Date.now();
    const hdrPill = $('updated-age-pill');
    if (hdrPill && state.lastUpdateMs > 0) {
      const next = fmtRelativeAge(state.lastUpdateMs, nowMs);
      if (next && hdrPill.textContent !== next) {
        hdrPill.textContent = next;
      }
      hdrPill.title = `Last update: ${new Date(state.lastUpdateMs).toLocaleString()}`;
    }
    const nodes = document.querySelectorAll('.hb-age[data-ts]');
    for (const el of nodes) {
      const ts = Number(el.getAttribute('data-ts'));
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const next = fmtRelativeAge(ts, nowMs);
      if (next && el.textContent !== next) {
        el.textContent = next;
      }
    }
  }

  function getSeatIcon(book, seatName) {
    const found = (book?.seats || []).find((s) => s.name === seatName);
    if (found && found.icon) return found.icon;
    return String(seatName || '?').slice(0, 1).toUpperCase() || '?';
  }

  function avatarUrl(seatName) {
    const clean = String(seatName || '').trim().toLowerCase();
    if (!SEAT_RE.test(clean) || failedAvatars.has(clean)) return '';
    return `./avatars/${encodeURIComponent(clean)}.png`;
  }

  function renderAvatarHtml(seatName, icon, opts = {}) {
    const clean = String(seatName || '').trim().toLowerCase();
    const mono = icon || clean.slice(0, 1).toUpperCase() || '?';
    const url = avatarUrl(clean);
    const cls = `avatar${opts.sm ? ' sm' : ''}${opts.active ? ' active' : ''}`;
    return `
      <span class="${cls}" aria-hidden="true">
        <span class="avatar-mono">${esc(mono)}</span>
        ${url ? `<img class="avatar-img" src="${esc(url)}" alt="" data-avatar-seat="${esc(clean)}">` : ''}
      </span>
    `;
  }

  function getTelemetry(book) {
    const t = state.telemetry && typeof state.telemetry === 'object' ? state.telemetry : {};
    const tokensCrunched = Number(t.tokensCrunched ?? book.puffTokens ?? 0) || 0;
    const smokeDensityPct = clamp(
      Number.isFinite(Number(t.smokeDensityPct))
        ? Math.round(Number(t.smokeDensityPct))
        : Math.round((tokensCrunched / 2000000) * 100),
      0,
      100
    );
    const rotationFrequency = Number(t.rotationFrequency ?? 0) || 0;
    const puffRate = Number(t.puffRate ?? 0) || 0;
    const cc = t.collectiveConscious && typeof t.collectiveConscious === 'object'
      ? {
          pct: clamp(Math.round(Number(t.collectiveConscious.pct) || 0), 0, 100),
          label: String(t.collectiveConscious.label || 'Idle'),
        }
      : { pct: 0, label: 'Idle' };
    const ash = t.collectedAshLevel && typeof t.collectedAshLevel === 'object'
      ? {
          pct: clamp(Math.round(Number(t.collectedAshLevel.pct) || 0), 0, 100),
          label: String(t.collectedAshLevel.label || 'Fresh'),
        }
      : { pct: 0, label: 'Fresh' };
    const inTheBlunt =
      String(t.inTheBlunt || book.inTheBlunt || book.topic || book.targetBar?.label || 'Waiting to spark').trim() ||
      'Waiting to spark';
    const fallbackWorkers = Object.values(state.swarmMembers || {}).filter(
      (m) => m && m.status === 'working'
    ).length;
    const activeWorkersCount = Number.isFinite(Number(t.activeWorkersCount))
      ? Math.max(0, Math.round(Number(t.activeWorkersCount)))
      : fallbackWorkers;
    const isActive =
      typeof t.isActive === 'boolean' ? t.isActive : activeWorkersCount > 0;
    const seatTokens =
      t.seatTokens && typeof t.seatTokens === 'object' ? t.seatTokens : {};
    return {
      inTheBlunt,
      tokensCrunched,
      cacheReadTokens: Number(t.cacheReadTokens ?? 0) || 0,
      smokeDensityPct,
      rotationFrequency,
      puffRate,
      collectiveConscious: cc,
      collectedAshLevel: ash,
      seshDurationMs: Number(t.seshDurationMs ?? 0) || 0,
      holdingContext: Boolean(t.holdingContext ?? book.holdingContext ?? false),
      puffCount: Number(t.puffCount ?? book.puffCount ?? 0) || 0,
      isActive,
      activeWorkersCount,
      seatTokens,
    };
  }

  function cleanHeaderEtag(res) {
    const raw = res?.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : '';
    if (!raw) return '';
    return raw.trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
  }

  function fetchRawJson(path, init = {}, timeoutMs = 0) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const externalSignal = init?.signal || null;
    if (externalSignal && externalSignal.aborted) {
      return Promise.resolve({
        ok: false,
        status: 0,
        etag: '',
        payload: null,
        aborted: true,
        timedOut: false,
      });
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let externallyAborted = false;
    let timeoutId = null;

    return new Promise((resolve) => {
      let settled = false;
      let onExternalAbort = null;

      const done = (result) => {
        if (settled) return;
        settled = true;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (externalSignal && onExternalAbort) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
        resolve(result);
      };

      if (externalSignal) {
        onExternalAbort = () => {
          externallyAborted = true;
          if (controller) {
            try {
              controller.abort();
            } catch {
              // Ignore abort errors on already-settled requests.
            }
          }
          // Settle immediately even if the host fetch wrapper never settles after abort.
          done({
            ok: false,
            status: 0,
            etag: '',
            payload: null,
            aborted: true,
            timedOut: false,
          });
        };
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }

      if (timeoutMs > 0) {
        timeoutId = setTimeout(() => {
          timedOut = true;
          if (controller) {
            try {
              controller.abort();
            } catch {
              // Ignore abort errors on already-settled requests.
            }
          }
          done({
            ok: false,
            status: 0,
            etag: '',
            payload: null,
            aborted: true,
            timedOut: true,
          });
        }, timeoutMs);
      }

      const fetchInit = controller ? { ...init, signal: controller.signal } : { ...init };
      // Keep a catch handler attached even after done() wins the race so late aborts never reject unhandled.
      Promise.resolve()
        .then(() => f(path, fetchInit))
        .then(async (res) => {
          const headerEtag = cleanHeaderEtag(res);
          // Treat 304 as a valid unchanged response so proxies/caches never trigger offline state.
          if (res.status === 304) {
            done({
              ok: true,
              status: 304,
              etag: headerEtag,
              payload: { ok: true, unchanged: true, ...(headerEtag ? { etag: headerEtag } : {}) },
              aborted: false,
              timedOut: false,
            });
            return;
          }
          const payload = await res.json().catch(() => null);
          const etag =
            (payload && typeof payload.etag === 'string' && payload.etag.trim()) || headerEtag;
          done({
            ok: res.ok,
            status: res.status,
            etag,
            payload,
            aborted: false,
            timedOut: false,
          });
        })
        .catch((err) => {
          if (timedOut) {
            done({
              ok: false,
              status: 0,
              etag: '',
              payload: null,
              aborted: true,
              timedOut: true,
            });
            return;
          }
          if (externallyAborted || (err && err.name === 'AbortError')) {
            done({
              ok: false,
              status: 0,
              etag: '',
              payload: null,
              aborted: true,
              timedOut: false,
            });
            return;
          }
          done({
            ok: false,
            status: 0,
            etag: '',
            payload: null,
            aborted: false,
            timedOut: false,
            error: err,
          });
        });
    });
  }

  async function apiFetch(path, init) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, init);
    const payload = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || payload.ok === false) {
      throw new Error(payload.error || `Request failed (${res.status})`);
    }
    return payload;
  }

  async function postAction(body, okToast) {
    if (state.busy) return false;
    state.busy = true;
    try {
      const convId = currentConvId();
      const payload = await apiFetch('/api/john-book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ...(convId ? { conversationId: convId } : {}) }),
      });
      applyPayload(payload);
      if (okToast) showToast(okToast);
      startLiveLoop(false);
      return true;
    } catch (err) {
      showToast(err.message || 'Action failed', true);
      return false;
    } finally {
      state.busy = false;
    }
  }

  // ---------- volumetric smoke particle engine (OffscreenCanvas worker + rAF fallback) ----------
  function createMainThreadSmokeEngine(canvasEl) {
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return null;

    const MAX_PARTICLES = 96;
    const SPRITE_SIZE = 96;
    const SPRITE_VARIANTS = 4;

    let width = 420;
    let height = 278;
    let dpr = 1;
    let isDark = true;
    let densityPct = 30;
    let isActive = true;
    let paused = false;
    let running = false;
    let rafId = null;
    let lastTime = 0;
    let elapsed = 0;
    let spawnCarry = 0;

    let originX = 0.5;
    let originY = 0.45;
    let targetX = 0.5;
    let targetY = 0.45;

    let coolSprites = [];
    let warmSprites = [];
    const particles = [];

    function hash2(ix, iy) {
      let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
      n = (n ^ (n >>> 13)) >>> 0;
      n = Math.imul(n, 1274126177) >>> 0;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    }

    function smoothstep(t) {
      return t * t * (3 - 2 * t);
    }

    function valueNoise2D(x, y) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = smoothstep(x - ix);
      const fy = smoothstep(y - iy);
      const a = hash2(ix, iy);
      const b = hash2(ix + 1, iy);
      const c = hash2(ix, iy + 1);
      const d = hash2(ix + 1, iy + 1);
      return a + (b - a) * fx + (c + (d - c) * fx - (a + (b - a) * fx)) * fy;
    }

    function fbm2D(x, y) {
      return (
        valueNoise2D(x, y) * 0.65 +
        valueNoise2D(x * 2.03 + 17.1, y * 2.03 - 9.4) * 0.35
      );
    }

    function curlNoise2D(x, y) {
      const eps = 0.04;
      const dNdy = (fbm2D(x, y + eps) - fbm2D(x, y - eps)) / (2 * eps);
      const dNdx = (fbm2D(x + eps, y) - fbm2D(x - eps, y)) / (2 * eps);
      return { x: dNdy, y: -dNdx };
    }

    function makePuffSprite(rgb, variant) {
      const c = document.createElement('canvas');
      c.width = SPRITE_SIZE;
      c.height = SPRITE_SIZE;
      const g = c.getContext('2d');
      if (!g) return null;
      const half = SPRITE_SIZE * 0.5;
      for (let i = 0; i < 4; i += 1) {
        const ang = (variant * 1.37 + i * 1.57) % (Math.PI * 2);
        const dist = half * (0.1 + (i % 2) * 0.12);
        const lx = half + Math.cos(ang) * dist;
        const ly = half + Math.sin(ang) * dist;
        const lr = half * (0.58 + ((variant + i) % 3) * 0.11);
        const grad = g.createRadialGradient(lx, ly, lr * 0.04, lx, ly, lr);
        grad.addColorStop(0, `rgba(${rgb}, 0.34)`);
        grad.addColorStop(0.38, `rgba(${rgb}, 0.18)`);
        grad.addColorStop(0.72, `rgba(${rgb}, 0.06)`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        g.fillStyle = grad;
        g.beginPath();
        g.arc(lx, ly, lr, 0, Math.PI * 2);
        g.fill();
      }
      return c;
    }

    function rebuildSprites() {
      const coolRgb = isDark ? '226, 232, 242' : '82, 92, 108';
      const warmRgb = isDark ? '251, 191, 36' : '217, 119, 6';
      coolSprites = [];
      warmSprites = [];
      for (let i = 0; i < SPRITE_VARIANTS; i += 1) {
        const cool = makePuffSprite(coolRgb, i);
        const warm = makePuffSprite(warmRgb, i + 2);
        if (cool) coolSprites.push(cool);
        if (warm) warmSprites.push(warm);
      }
    }

    function applySize() {
      const safeW = Math.max(1, Math.round(width));
      const safeH = Math.max(1, Math.round(height));
      const safeDpr = Math.max(1, Math.min(2, Number(dpr) || 1));
      canvasEl.width = Math.round(safeW * safeDpr);
      canvasEl.height = Math.round(safeH * safeDpr);
      ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
    }

    function spawnParticle(isEmberWisp, burstBoost = 0) {
      if (particles.length >= MAX_PARTICLES) return;
      const ox = originX * width;
      const oy = originY * height;
      const spread = isEmberWisp ? 5 + burstBoost * 5 : 9 + burstBoost * 10;
      const isIdleWisp = burstBoost <= 0.05;
      particles.push({
        x: ox + (Math.random() - 0.5) * spread * 2,
        y: oy + (Math.random() - 0.5) * 4,
        vx: (Math.random() - 0.5) * (10 + burstBoost * 18),
        vy: -(14 + Math.random() * 16 + burstBoost * 20 + (isActive ? 4 : 0)),
        radius: isIdleWisp
          ? 5 + Math.random() * 4
          : isEmberWisp
            ? 8 + Math.random() * 6 + burstBoost * 3
            : 11 + Math.random() * 11 + burstBoost * 5,
        expand: isEmberWisp ? 1.6 + Math.random() * 0.8 : 2.4 + Math.random() * 1.7,
        age: 0,
        life: isEmberWisp ? 1.4 + Math.random() * 1.1 : 2.8 + Math.random() * 2.4,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.55,
        alphaPeak: isIdleWisp
          ? 0.06 + Math.random() * 0.04
          : isEmberWisp
            ? (isDark ? 0.24 : 0.18) + Math.random() * 0.08
            : (isDark ? 0.2 : 0.15) + Math.random() * 0.09,
        variant: Math.floor(Math.random() * SPRITE_VARIANTS),
        warm: isEmberWisp,
        seed: Math.random() * 100,
      });
    }

    let burstEnergy = 0;
    function triggerPuff(intensity = 1) {
      const safe = Math.max(0.2, Math.min(1.5, Number(intensity) || 1));
      burstEnergy = Math.min(1.5, burstEnergy + safe);
      const count = Math.round(8 + safe * 10);
      for (let i = 0; i < count; i += 1) {
        spawnParticle(i < Math.max(2, Math.round(count * 0.28)), safe);
      }
    }

    function step(now) {
      if (!running || paused) return;
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const follow = 1 - Math.exp(-6.5 * dt);
      originX += (targetX - originX) * follow;
      originY += (targetY - originY) * follow;

      burstEnergy *= Math.exp(-dt * 0.65);
      if (burstEnergy < 0.01) burstEnergy = 0;
      const idleRate = isActive ? 0.45 : 0.15;
      const burstRate = burstEnergy > 0.08 ? burstEnergy * 9.5 : 0;
      spawnCarry += (idleRate + burstRate) * dt;
      while (spawnCarry >= 1) {
        spawnCarry -= 1;
        spawnParticle(Math.random() < (burstEnergy > 0.08 ? 0.28 : 0.35), burstEnergy);
      }

      ctx.clearRect(0, 0, width, height);
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          particles.splice(i, 1);
          continue;
        }
        const t = p.age / p.life;
        const curl = curlNoise2D(
          p.x * 0.012 + elapsed * 0.14 + p.seed * 0.05,
          p.y * 0.012 - elapsed * 0.22
        );
        const turb = (18 + t * 30) * dt;
        p.vx += curl.x * turb;
        p.vy += curl.y * turb * 0.45 - 6.5 * dt;
        const drag = Math.exp(-1.15 * dt);
        p.vx *= drag;
        p.vy = Math.max(-52, Math.min(-6, p.vy));
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.rotSpeed * dt;

        const fadeIn = Math.min(1, t / 0.16);
        const fadeOut = Math.pow(1 - t, 1.55);
        const alpha = p.alphaPeak * smoothstep(fadeIn) * fadeOut;
        if (alpha <= 0.004) continue;

        const r = p.radius * (1 + Math.pow(t, 0.82) * p.expand);
        const spriteList = p.warm && t < 0.45 ? warmSprites : coolSprites;
        const sprite = spriteList[p.variant % spriteList.length];
        if (!sprite) continue;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(sprite, -r, -r, r * 2, r * 2);
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(step);
    }

    function cancelLoop() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    return {
      init(opts) {
        width = Number(opts.width) || 420;
        height = Number(opts.height) || 278;
        dpr = Number(opts.dpr) || 1;
        isDark = opts.isDark !== false;
        if (Number.isFinite(opts.originX)) {
          originX = opts.originX;
          targetX = opts.originX;
        }
        if (Number.isFinite(opts.originY)) {
          originY = opts.originY;
          targetY = opts.originY;
        }
        if (Number.isFinite(opts.densityPct)) densityPct = opts.densityPct;
        if (typeof opts.isActive === 'boolean') isActive = opts.isActive;
        paused = Boolean(opts.paused);
        rebuildSprites();
        applySize();
        running = true;
        lastTime = 0;
        if (!paused) rafId = window.requestAnimationFrame(step);
      },
      resize(w, h, nextDpr) {
        width = Number(w) || width;
        height = Number(h) || height;
        dpr = Number(nextDpr) || dpr;
        applySize();
      },
      setOrigin(x, y, immediate) {
        if (Number.isFinite(x)) targetX = x;
        if (Number.isFinite(y)) targetY = y;
        if (immediate) {
          originX = targetX;
          originY = targetY;
        }
      },
      setTheme(nextDark) {
        const d = Boolean(nextDark);
        if (d !== isDark) {
          isDark = d;
          rebuildSprites();
        }
      },
      setIntensity(nextDensity, nextActive) {
        if (Number.isFinite(nextDensity)) densityPct = nextDensity;
        if (typeof nextActive === 'boolean') isActive = nextActive;
      },
      puff(intensity = 1) {
        if (!paused && running) triggerPuff(intensity);
      },
      setPaused(nextPaused, clear) {
        paused = Boolean(nextPaused);
        if (paused) {
          cancelLoop();
          lastTime = 0;
          if (clear) {
            particles.length = 0;
            ctx.clearRect(0, 0, width, height);
          }
        } else if (running && rafId === null) {
          lastTime = 0;
          rafId = window.requestAnimationFrame(step);
        }
      },
      stop() {
        running = false;
        cancelLoop();
        particles.length = 0;
        ctx.clearRect(0, 0, width, height);
      },
    };
  }

  function createSmokeController() {
    const reducedMotionMql = window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    let started = false;
    let worker = null;
    let workerReady = false;
    let workerReadyTimer = null;
    let fallbackEngine = null;
    let resizeObserver = null;

    let lastWidth = 420;
    let lastHeight = 278;
    let lastDpr = Math.min(2, window.devicePixelRatio || 1);
    let isDark = document.documentElement.dataset.theme !== 'light';
    let originX = 0.5;
    let originY = 0.45;
    let hasOrigin = false;
    let densityPct = 30;
    let isActive = true;
    let lastGraphGeom = null;

    function isReducedMotion() {
      return Boolean(reducedMotionMql && reducedMotionMql.matches);
    }

    function shouldPause() {
      return isReducedMotion() || document.hidden || state.tab !== 'overview';
    }

    function measureStage() {
      const canvas = $('hb-smoke-canvas');
      if (!canvas) return false;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      lastWidth = Math.round(rect.width);
      lastHeight = Math.round(rect.height);
      lastDpr = Math.min(2, window.devicePixelRatio || 1);
      return true;
    }

    function sendResize() {
      if (!measureStage()) return;
      if (worker && workerReady) {
        worker.postMessage({ type: 'resize', width: lastWidth, height: lastHeight, dpr: lastDpr });
      } else if (fallbackEngine) {
        fallbackEngine.resize(lastWidth, lastHeight, lastDpr);
      }
      if (lastGraphGeom) {
        projectGraphOrigin(lastGraphGeom.x, lastGraphGeom.y, lastGraphGeom.w, lastGraphGeom.h, true);
      }
    }

    function projectGraphOrigin(svgX, svgY, svgW, svgH, immediate = false) {
      const canvas = $('hb-smoke-canvas');
      const svg = $('graph-wrap')?.querySelector('.rotation-svg');
      if (!canvas || !svg || !svgW || !svgH) return;
      const cRect = canvas.getBoundingClientRect();
      const sRect = svg.getBoundingClientRect();
      if (cRect.width < 2 || cRect.height < 2 || sRect.width < 2 || sRect.height < 2) return;

      const px = sRect.left - cRect.left + (svgX / svgW) * sRect.width;
      const py = sRect.top - cRect.top + (svgY / svgH) * sRect.height;
      const nx = clamp(px / cRect.width, 0.05, 0.95);
      const ny = clamp(py / cRect.height, 0.08, 0.92);
      const snap = immediate || !hasOrigin;
      originX = nx;
      originY = ny;
      hasOrigin = true;

      if (worker && workerReady) {
        worker.postMessage({ type: 'origin', x: nx, y: ny, immediate: snap });
      } else if (fallbackEngine) {
        fallbackEngine.setOrigin(nx, ny, snap);
      }
    }

    function startFallback(canvas) {
      if (fallbackEngine || !canvas) return;
      fallbackEngine = createMainThreadSmokeEngine(canvas);
      if (!fallbackEngine) return;
      measureStage();
      fallbackEngine.init({
        width: lastWidth,
        height: lastHeight,
        dpr: lastDpr,
        isDark,
        originX,
        originY,
        densityPct,
        isActive,
        paused: shouldPause(),
      });
    }

    function cleanupFailedWorker(canvas) {
      if (workerReadyTimer) {
        clearTimeout(workerReadyTimer);
        workerReadyTimer = null;
      }
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore terminate error on failed worker.
        }
        worker = null;
      }
      workerReady = false;
      startFallback(canvas);
    }

    function init() {
      if (started || isReducedMotion()) return;
      const canvas = $('hb-smoke-canvas');
      if (!canvas) return;
      started = true;
      measureStage();

      if (typeof ResizeObserver === 'function') {
        const stage = canvas.parentElement || canvas;
        resizeObserver = new ResizeObserver(() => sendResize());
        resizeObserver.observe(stage);
      } else {
        window.addEventListener('resize', sendResize);
      }

      const canOffscreen =
        typeof canvas.transferControlToOffscreen === 'function' &&
        typeof Worker === 'function';

      if (!canOffscreen) {
        startFallback(canvas);
        return;
      }

      try {
        const candidate = new Worker('./smoke-worker.js');
        worker = candidate;

        // Wait for the worker ready handshake before detaching the canvas so
        // 404 or CSP failures fall back to main-thread 2D rendering cleanly.
        workerReadyTimer = setTimeout(() => {
          if (!workerReady && worker === candidate) {
            cleanupFailedWorker(canvas);
          }
        }, 1500);

        candidate.onmessage = (e) => {
          if (!e?.data || e.data.type !== 'ready' || worker !== candidate || workerReady) return;
          if (workerReadyTimer) {
            clearTimeout(workerReadyTimer);
            workerReadyTimer = null;
          }
          try {
            measureStage();
            const offscreen = canvas.transferControlToOffscreen();
            workerReady = true;
            candidate.postMessage(
              {
                type: 'init',
                canvas: offscreen,
                width: lastWidth,
                height: lastHeight,
                dpr: lastDpr,
                isDark,
                originX,
                originY,
                densityPct,
                isActive,
                paused: shouldPause(),
              },
              [offscreen]
            );
          } catch {
            cleanupFailedWorker(canvas);
          }
        };

        candidate.onerror = () => {
          if (!workerReady && worker === candidate) {
            cleanupFailedWorker(canvas);
          }
        };
        candidate.onmessageerror = () => {
          if (!workerReady && worker === candidate) {
            cleanupFailedWorker(canvas);
          }
        };
      } catch {
        cleanupFailedWorker(canvas);
      }
    }

    function syncPause() {
      const reduced = isReducedMotion();
      const paused = shouldPause();
      if (!started && !reduced && state.loaded) {
        init();
        return;
      }
      if (worker && workerReady) {
        worker.postMessage({ type: 'pause', paused, clear: reduced });
      } else if (fallbackEngine) {
        fallbackEngine.setPaused(paused, reduced);
      }
    }

    if (reducedMotionMql && reducedMotionMql.addEventListener) {
      reducedMotionMql.addEventListener('change', () => syncPause());
    }

    return {
      init,
      resize: sendResize,
      syncPause,
      puff(intensity = 1) {
        const safe = Math.max(0.2, Math.min(1.5, Number(intensity) || 1));
        if (!started && !isReducedMotion()) init();
        if (shouldPause()) return;
        if (worker && workerReady) {
          worker.postMessage({ type: 'puff', intensity: safe });
        } else if (fallbackEngine && typeof fallbackEngine.puff === 'function') {
          fallbackEngine.puff(safe);
        }
      },
      setTheme(nextDark) {
        isDark = Boolean(nextDark);
        if (worker && workerReady) {
          worker.postMessage({ type: 'theme', isDark });
        } else if (fallbackEngine) {
          fallbackEngine.setTheme(isDark);
        }
      },
      syncFromGraph(svgX, svgY, svgW, svgH, nextDensity, nextActive) {
        lastGraphGeom = { x: svgX, y: svgY, w: svgW, h: svgH };
        densityPct = Number.isFinite(Number(nextDensity)) ? Number(nextDensity) : densityPct;
        isActive = Boolean(nextActive);
        if (!started && !isReducedMotion()) {
          init();
        }
        if (worker && workerReady) {
          worker.postMessage({ type: 'intensity', densityPct, isActive });
        } else if (fallbackEngine) {
          fallbackEngine.setIntensity(densityPct, isActive);
        }
        projectGraphOrigin(svgX, svgY, svgW, svgH, false);
      },
      stop() {
        if (workerReadyTimer) {
          clearTimeout(workerReadyTimer);
          workerReadyTimer = null;
        }
        if (resizeObserver) {
          resizeObserver.disconnect();
          resizeObserver = null;
        } else {
          window.removeEventListener('resize', sendResize);
        }
        if (worker) {
          try {
            if (workerReady) worker.postMessage({ type: 'stop' });
            worker.terminate();
          } catch {
            // Ignore worker shutdown errors.
          }
          worker = null;
          workerReady = false;
        }
        if (fallbackEngine) {
          fallbackEngine.stop();
          fallbackEngine = null;
        }
        started = false;
      },
    };
  }

  smokeController = createSmokeController();

  // ---------- tabs ----------
  function setTab(tab) {
    if (!['overview', 'board', 'notes'].includes(tab)) return;
    state.tab = tab;
    for (const btn of document.querySelectorAll('.tab[data-tab]')) {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    }
    for (const panel of document.querySelectorAll('.tab-body')) {
      panel.classList.toggle('active', panel.id === `tab-${tab}`);
    }
    if (smokeController) {
      smokeController.syncPause();
      if (tab === 'overview') {
        smokeController.resize();
      }
    }
  }

  // ---------- SVG geometry helpers ----------
  function polarToCartesian(cx, cy, r, deg) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  function arcPath(cx, cy, r, startDeg, endDeg, sweep) {
    const start = polarToCartesian(cx, cy, r, startDeg);
    const end = polarToCartesian(cx, cy, r, endDeg);
    const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} ${sweep} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }

  function countNotesTabItems(book) {
    const crowned = book.entries.filter((e) => e.kind === 'john-of-all-johns').length;
    const johns = book.entries.filter((e) => e.kind === 'john').length;
    const dreNotes = book.entries.filter((e) => e.kind === 'note' || e.seat === 'dre').length;
    return crowned + johns + dreNotes + (book.dispatchedBuilders || []).length;
  }

  function ensureHeaderTokensPill() {
    let pill = $('tokens-pill');
    if (pill) return pill;
    const container = document.querySelector('.header-pills');
    if (!container) return null;
    pill = document.createElement('span');
    pill.id = 'tokens-pill';
    pill.className = 'hdr-pill hdr-pill-tokens';
    // Highlight the always-visible token counter without modifying styles.css.
    pill.style.cssText =
      'border-color:color-mix(in srgb,var(--hb-ember) 34%,transparent);' +
      'background:var(--hb-ember-soft);color:var(--hb-ember);font-weight:600;';
    container.appendChild(pill);
    return pill;
  }

  function buildAllowedHotboxSeats(book) {
    const allowed = new Set();
    const seats = book && Array.isArray(book.seats) ? book.seats : [];
    for (const s of seats) {
      const name = String(s && typeof s === 'object' ? s.name : s || '')
        .trim()
        .toLowerCase();
      if (name) allowed.add(name);
    }
    return allowed;
  }

  function filterHotboxSwarmBoard(swarmBoard, book) {
    if (!Array.isArray(swarmBoard) || !swarmBoard.length) return [];
    const allowed = buildAllowedHotboxSeats(book);
    if (!allowed.size) return [];
    return swarmBoard.filter((m) => {
      const author = String(m?.agent || m?.sender || m?.author || '')
        .trim()
        .toLowerCase();
      if (!author || !allowed.has(author)) return false;
      if (author === 'coordinator') {
        const text = String(m?.text || '').trim();
        const mention = /^@([a-z0-9][a-z0-9_-]*)/i.exec(text);
        if (mention && !allowed.has(mention[1].toLowerCase())) return false;
      }
      return true;
    });
  }

  // ---------- rendering ----------
  function renderHeader(book, tele) {
    const barStatus = book.targetBar?.status || 'grinding';
    const notesTotal = countNotesTabItems(book);
    const swarmBoardCount = filterHotboxSwarmBoard(state.swarmBoard, book).length;
    const latestMs = computeLatestUpdateMs(book);
    const sig = JSON.stringify({
      status: barStatus,
      round: book.round,
      holdingContext: tele.holdingContext,
      isActive: tele.isActive,
      activeWorkersCount: tele.activeWorkersCount,
      entries: book.entries.length,
      swarmBoardCount,
      swarmHead: state.swarmHead,
      latestMs,
      notesTotal,
      tokensCrunched: tele.tokensCrunched,
      cacheReadTokens: tele.cacheReadTokens,
      puffRate: tele.puffRate,
      smokeDensityPct: tele.smokeDensityPct,
      rotationFrequency: tele.rotationFrequency,
    });
    if (state.sigs.header === sig) return;
    state.sigs.header = sig;

    const activityPill = $('activity-pill');
    const activityLabel = $('activity-label');
    const activityWorkers = $('activity-workers');
    activityPill.classList.toggle('is-active', tele.isActive);
    activityPill.classList.toggle('is-idle', !tele.isActive);
    activityLabel.textContent = tele.isActive ? 'Active' : 'Idle';
    if (tele.isActive && tele.activeWorkersCount > 0) {
      activityWorkers.textContent = `${tele.activeWorkersCount} working`;
      activityWorkers.classList.remove('hidden');
    } else {
      activityWorkers.textContent = '';
      activityWorkers.classList.add('hidden');
    }

    const statusPill = $('status-pill');
    statusPill.dataset.status = barStatus;
    statusPill.textContent = formatStatusLabel(barStatus);

    $('mode-pill').textContent = tele.holdingContext ? 'Holding Context' : 'Hotbox';
    $('round-pill').textContent = `R${book.round || 1}`;

    const tokensPill = ensureHeaderTokensPill();
    if (tokensPill) {
      tokensPill.textContent = `${fmtTokens(tele.tokensCrunched)} tok`;
      tokensPill.title =
        `Tokens Crunched: ${fmtInt(tele.tokensCrunched)} | ` +
        `Cache Read: ${fmtTokens(tele.cacheReadTokens)} | ` +
        `Puff Rate: ${fmtInt(tele.puffRate)} tok/s | ` +
        `Smoke Density: ${tele.smokeDensityPct}% | ` +
        `Rotation: ${tele.rotationFrequency.toFixed(2)} passes/min`;
    }

    if (latestMs > 0) state.lastUpdateMs = latestMs;
    const agePill = ensureHeaderUpdatedPill();
    if (agePill) {
      if (state.lastUpdateMs > 0) {
        agePill.textContent = fmtRelativeAge(state.lastUpdateMs);
        agePill.title = `Last update: ${new Date(state.lastUpdateMs).toLocaleString()}`;
        agePill.classList.remove('hidden');
      } else {
        agePill.classList.add('hidden');
      }
    }

    const boardCount = book.entries.length || swarmBoardCount;
    $('tab-count-board').textContent = boardCount ? String(boardCount) : '';
    $('tab-count-notes').textContent = notesTotal ? String(notesTotal) : '';
  }

  function renderBluntBanner(tele) {
    if (state.editingBlunt) return;
    const text = tele.inTheBlunt;
    if (state.sigs.blunt === text) return;
    state.sigs.blunt = text;
    $('blunt-text').textContent = text;
  }

  function renderGraph(book, tele) {
    const seats = book.seats || [];
    const builders = book.dispatchedBuilders || [];
    const velPct = clamp(Math.round((tele.puffRate / 10000) * 100), 0, 100);
    const sig = JSON.stringify({
      seats,
      activeHolder: book.activeHolder,
      round: book.round,
      builders,
      swarmMembers: state.swarmMembers,
      smokeDensityPct: tele.smokeDensityPct,
      puffRate: tele.puffRate,
      holdingContext: tele.holdingContext,
      failedAvatars: failedAvatars.size,
    });
    if (state.sigs.graph === sig) return;
    state.sigs.graph = sig;

    if (!seats.length) {
      $('graph-round-badge').textContent = `Round ${book.round || 1}`;
      $('graph-wrap').innerHTML = '<p class="empty-note">No rotation seats configured yet.</p>';
      return;
    }

    $('graph-round-badge').textContent = `Round ${book.round || 1}: ${book.activeHolder || '-'} holding`;

    const width = 420;
    const baseHeight = 278;
    const spurtRows = builders.length ? Math.ceil(builders.length / 2) : 0;
    const height = baseHeight + (spurtRows ? 18 + spurtRows * 34 : 0);
    const cx = 210;
    const cy = 138;
    const orbitR = 82;
    const nodeR = 21;
    const arcR = 126;

    const positions = seats.map((seat, i) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, seats.length);
      return {
        seat,
        angle,
        x: cx + orbitR * Math.cos(angle),
        y: cy + orbitR * Math.sin(angle),
      };
    });

    const activeIdx = seats.findIndex((s) => s.name === book.activeHolder);

    // Left radial Puff Depth arc (232 -> 308 deg, clockwise sweep=1)
    const leftTrack = arcPath(cx, cy, arcR, 232, 308, 1);
    const leftFillPct = tele.smokeDensityPct > 0 ? Math.max(4, tele.smokeDensityPct) : 0;
    const leftFill = leftFillPct > 0
      ? arcPath(cx, cy, arcR, 232, 232 + (76 * leftFillPct) / 100, 1)
      : '';

    // Right radial Token Velocity arc (128 -> 52 deg, counter-clockwise sweep=0)
    const rightTrack = arcPath(cx, cy, arcR, 128, 52, 0);
    const rightFillPct = tele.puffRate > 0 ? Math.max(5, velPct) : 0;
    const rightFill = rightFillPct > 0
      ? arcPath(cx, cy, arcR, 128, 128 - (76 * rightFillPct) / 100, 0)
      : '';

    // Curved directional edges around the circle
    const edgeSvg = [];
    if (positions.length > 1) {
      const step = (2 * Math.PI) / positions.length;
      for (let i = 0; i < positions.length; i++) {
        const a = positions[i];
        const b = positions[(i + 1) % positions.length];
        const midAngle = a.angle + step / 2;
        const ctrlR = orbitR * 1.13;
        const ctrlX = cx + ctrlR * Math.cos(midAngle);
        const ctrlY = cy + ctrlR * Math.sin(midAngle);

        const d1x = ctrlX - a.x;
        const d1y = ctrlY - a.y;
        const d1 = Math.hypot(d1x, d1y) || 1;
        const sx = a.x + (d1x / d1) * (nodeR + 4);
        const sy = a.y + (d1y / d1) * (nodeR + 4);

        const d2x = ctrlX - b.x;
        const d2y = ctrlY - b.y;
        const d2 = Math.hypot(d2x, d2y) || 1;
        const ex = b.x + (d2x / d2) * (nodeR + 8);
        const ey = b.y + (d2y / d2) * (nodeR + 8);

        const isNext = i === activeIdx;
        edgeSvg.push(
          `<path class="svg-edge${isNext ? ' next-edge' : ''}" d="M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}" marker-end="url(#${isNext ? 'hb-arrow-active' : 'hb-arrow'})" />`
        );
      }
    }

    // Dashed dre -> builder spurt edges below the circle
    const spurtSvg = [];
    const builderNodesSvg = [];
    if (builders.length > 0) {
      const drePos = positions.find((p) => p.seat.name === 'dre') || positions[positions.length - 1] || { x: cx, y: cy };
      builders.forEach((b, idx) => {
        const row = Math.floor(idx / 2);
        const col = idx % 2;
        const isLastSingle = idx === builders.length - 1 && builders.length % 2 === 1;
        const bx = isLastSingle ? cx : col === 0 ? 122 : 298;
        const by = baseHeight + 16 + row * 34;
        const ctrlX = (drePos.x + bx) / 2;
        const ctrlY = Math.max(drePos.y, by - 26);
        spurtSvg.push(
          `<path class="svg-spurt-edge" d="M ${drePos.x.toFixed(1)} ${(drePos.y + nodeR).toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${bx.toFixed(1)} ${(by - 14).toFixed(1)}" marker-end="url(#hb-arrow-spurt)" />`
        );
        const liveStatus = state.swarmMembers[b.name]?.status || b.status || 'working';
        const label = b.name.length > 18 ? `${b.name.slice(0, 17)}..` : b.name;
        builderNodesSvg.push(`
          <g>
            <title>${esc(`${b.name} (${liveStatus}) - ${b.johnTitle || ''}`)}</title>
            <rect class="svg-builder-box" x="${(bx - 74).toFixed(1)}" y="${(by - 13).toFixed(1)}" width="148" height="26" rx="6" />
            <text class="svg-builder-label" x="${bx.toFixed(1)}" y="${by.toFixed(1)}">${esc(label)}</text>
          </g>
        `);
      });
    }

    // Clip paths + Seat nodes with HD circular avatars
    const clipsSvg = [];
    const nodesSvg = positions
      .map(({ seat, angle, x, y }, idx) => {
        const isActive = seat.name === book.activeHolder;
        const swarmStatus = state.swarmMembers[seat.name]?.status;
        const tooltip = swarmStatus
          ? `${seat.name} - ${seat.role} (swarm: ${swarmStatus}). Click to pass.`
          : `${seat.name} - ${seat.role}. Click to pass.`;
        const clipId = `hb-clip-${idx}`;
        const url = avatarUrl(seat.name);
        const mono = seat.icon || seat.name.slice(0, 1).toUpperCase();
        const labelY = Math.sin(angle) < -0.75 ? y - nodeR - 8 : y + nodeR + 13;

        clipsSvg.push(`<clipPath id="${clipId}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${nodeR - 1}" /></clipPath>`);

        const emberAura = isActive
          ? `
            <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${nodeR + 13}" fill="url(#hb-ember-glow)" pointer-events="none" />
            <circle class="svg-pulse" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${nodeR}" />
          `
          : '';

        const avatarImg = url
          ? `<image href="${esc(url)}" x="${(x - nodeR + 1).toFixed(1)}" y="${(y - nodeR + 1).toFixed(1)}" width="${(nodeR - 1) * 2}" height="${(nodeR - 1) * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" data-avatar-seat="${esc(seat.name)}" />`
          : '';

        return `
          <g class="svg-seat${isActive ? ' active' : ''}" data-seat="${esc(seat.name)}" role="button" tabindex="0">
            <title>${esc(tooltip)}</title>
            ${emberAura}
            <circle class="svg-seat-bg" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${nodeR}" />
            <text class="svg-seat-monogram" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${esc(mono)}</text>
            ${avatarImg}
            <circle class="svg-seat-ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${nodeR}" />
            <text class="svg-seat-name" x="${x.toFixed(1)}" y="${labelY.toFixed(1)}">${esc(seat.name)}</text>
          </g>
        `;
      })
      .join('');

    const holderLabel = book.activeHolder ? `${book.activeHolder} holding` : 'idle';
    const centerBadgeH = tele.holdingContext ? 48 : 38;
    const centerBadgeY = cy - centerBadgeH / 2;

    $('graph-wrap').innerHTML = `
      <svg class="rotation-svg" viewBox="0 0 ${width} ${height}" aria-label="Hotbox rotation graph">
        <defs>
          <radialGradient id="hb-ember-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.48" />
            <stop offset="60%" stop-color="#f59e0b" stop-opacity="0.16" />
            <stop offset="100%" stop-color="#f59e0b" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="hb-arc-left" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stop-color="#f472b6" />
            <stop offset="100%" stop-color="#f59e0b" />
          </linearGradient>
          <linearGradient id="hb-arc-right" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stop-color="#818cf8" />
            <stop offset="100%" stop-color="#f59e0b" />
          </linearGradient>
          <marker id="hb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--hb-fg-faint)" />
          </marker>
          <marker id="hb-arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--hb-ember)" />
          </marker>
          <marker id="hb-arrow-spurt" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--hb-indigo)" />
          </marker>
          ${clipsSvg.join('')}
        </defs>

        <!-- Radial Puff Depth (left) & Token Velocity (right) arcs -->
        <path class="svg-arc-track" d="${leftTrack}" />
        ${leftFill ? `<path class="svg-arc-fill" stroke="url(#hb-arc-left)" d="${leftFill}" />` : ''}
        <text class="svg-arc-label" x="40" y="${cy - 4}">Puff Depth</text>
        <text class="svg-arc-val" x="40" y="${cy + 11}">${esc(tele.smokeDensityPct)}%</text>

        <path class="svg-arc-track" d="${rightTrack}" />
        ${rightFill ? `<path class="svg-arc-fill" stroke="url(#hb-arc-right)" d="${rightFill}" />` : ''}
        <text class="svg-arc-label" x="380" y="${cy - 4}">Token Vel</text>
        <text class="svg-arc-val" x="380" y="${cy + 11}">${esc(fmtTokens(tele.puffRate))}/s</text>

        ${edgeSvg.join('')}
        ${spurtSvg.join('')}

        <g>
          <rect class="svg-center-badge" x="${cx - 56}" y="${centerBadgeY.toFixed(1)}" width="112" height="${centerBadgeH}" rx="8" />
          <text class="svg-center-round" x="${cx}" y="${(centerBadgeY + 15).toFixed(1)}">Round ${esc(book.round || 1)}</text>
          <text class="svg-center-holder" x="${cx}" y="${(centerBadgeY + 29).toFixed(1)}">${esc(holderLabel)}</text>
          ${tele.holdingContext ? `<text class="svg-center-ctx" x="${cx}" y="${(centerBadgeY + 41).toFixed(1)}">HOLDING CTX</text>` : ''}
        </g>

        ${nodesSvg}
        ${builderNodesSvg.join('')}
      </svg>
    `;

    if (smokeController) {
      const emberPos = activeIdx >= 0 ? positions[activeIdx] : { x: cx, y: cy };
      smokeController.syncFromGraph(
        emberPos.x,
        emberPos.y - nodeR * 0.72,
        width,
        height,
        tele.smokeDensityPct,
        tele.isActive
      );
    }
  }

  function renderQuickActions(tele) {
    const sig = JSON.stringify({
      holdingContext: tele.holdingContext,
      puffCount: tele.puffCount,
    });
    if (state.sigs.quickActions === sig) return;
    state.sigs.quickActions = sig;

    const holdBtn = $('btn-hold');
    holdBtn.classList.toggle('is-active', tele.holdingContext);
    holdBtn.setAttribute('aria-pressed', tele.holdingContext ? 'true' : 'false');
    $('btn-hold-label').textContent = tele.holdingContext ? 'Holding Ctx' : 'Hold Context';

    const puffBadge = $('puff-count-badge');
    if (tele.puffCount > 0) {
      puffBadge.textContent = String(tele.puffCount);
      puffBadge.classList.remove('hidden');
    } else {
      puffBadge.classList.add('hidden');
    }
  }

  function renderTelemetry(tele) {
    const sig = JSON.stringify({
      tokensCrunched: tele.tokensCrunched,
      cacheReadTokens: tele.cacheReadTokens,
      smokeDensityPct: tele.smokeDensityPct,
      rotationFrequency: tele.rotationFrequency,
      puffRate: tele.puffRate,
      collectiveConscious: tele.collectiveConscious,
      collectedAshLevel: tele.collectedAshLevel,
      swarmHead: state.swarmHead,
      lastActivityAt: tele.lastActivityAt || '',
    });
    if (state.sigs.telemetry === sig) return;
    state.sigs.telemetry = sig;

    const tagBase = state.swarmHead > 0 ? `Swarm #${state.swarmHead}` : 'Live metrics';
    const lastMs = parseTimestampMs(tele.lastActivityAt) || state.lastUpdateMs || 0;
    $('telemetry-swarm-tag').innerHTML = lastMs
      ? `${esc(tagBase)} · ${esc(fmtTime(lastMs))} ${renderAgeSpan(lastMs)}`
      : esc(tagBase);

    const rotPct = clamp(Math.round((tele.rotationFrequency / 3) * 100), 0, 100);
    const velPct = clamp(Math.round((tele.puffRate / 10000) * 100), 0, 100);
    const totalWithCache = tele.tokensCrunched + tele.cacheReadTokens;
    const cacheSharePct =
      totalWithCache > 0 ? clamp(Math.round((tele.cacheReadTokens / totalWithCache) * 100), 0, 100) : 0;

    const rows = [
      {
        label: 'Tokens Crunched',
        value: fmtTokens(tele.tokensCrunched),
        sub: `${tele.smokeDensityPct}% density`,
        pct: tele.smokeDensityPct,
        cls: 'tele-fill-ember',
      },
      {
        label: 'Cache Read Tokens',
        value: fmtTokens(tele.cacheReadTokens),
        sub: totalWithCache > 0 ? `${cacheSharePct}% of total` : '',
        pct: cacheSharePct,
        cls: 'tele-fill-indigo',
      },
      {
        label: 'Puff Rate',
        value: `${fmtInt(tele.puffRate)} tok/s`,
        sub: '',
        pct: velPct,
        cls: 'tele-fill-rose',
      },
      {
        label: 'Rotation Frequency',
        value: `${tele.rotationFrequency.toFixed(2)} passes/min`,
        sub: '',
        pct: rotPct,
        cls: 'tele-fill-indigo',
      },
      {
        label: 'Collective Conscious',
        value: `${tele.collectiveConscious.pct}%`,
        sub: tele.collectiveConscious.label,
        pct: tele.collectiveConscious.pct,
        cls: 'tele-fill-emerald',
      },
      {
        label: 'Collected Ash Level',
        value: `${tele.collectedAshLevel.pct}%`,
        sub: tele.collectedAshLevel.label,
        pct: tele.collectedAshLevel.pct,
        cls: 'tele-fill-ash',
      },
    ];

    $('telemetry-body').innerHTML = rows
      .map(
        (r) => `
        <div class="tele-row">
          <div class="tele-head">
            <span class="tele-label">${esc(r.label)}</span>
            <span class="tele-value">${esc(r.value)}${r.sub ? `<span class="tele-sub">(${esc(r.sub)})</span>` : ''}</span>
          </div>
          <div class="tele-track" role="progressbar" aria-valuenow="${esc(r.pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(r.label)}">
            <div class="tele-fill ${esc(r.cls)}" style="width: ${esc(r.pct)}%"></div>
          </div>
        </div>`
      )
      .join('');
  }

  function renderSeats(book, tele) {
    const seats = book.seats || [];
    const activeIdx = seats.findIndex((s) => s.name === book.activeHolder);
    const onDeckIdx = seats.length > 1 && activeIdx >= 0 ? (activeIdx + 1) % seats.length : -1;

    const hitCounts = {};
    const postedThisRound = new Set();
    for (const e of book.entries || []) {
      const seat = String(e.seat || '').toLowerCase();
      hitCounts[seat] = (hitCounts[seat] || 0) + 1;
      if (Number(e.round) === Number(book.round)) {
        postedThisRound.add(seat);
      }
    }

    const seatTokens = tele?.seatTokens || {};
    const lastSeenBySeat = {};
    const bumpSeatTime = (name, ts) => {
      if (!name) return;
      const ms = parseTimestampMs(ts);
      if (ms > (lastSeenBySeat[name] || 0)) lastSeenBySeat[name] = ms;
    };
    for (const e of book.entries || []) bumpSeatTime(e?.seat, e?.timestamp);
    for (const m of state.swarmBoard || []) bumpSeatTime(m?.agent, m?.time);

    const sig = JSON.stringify({
      seats,
      activeHolder: book.activeHolder,
      round: book.round,
      hitCounts,
      postedThisRound: Array.from(postedThisRound).sort(),
      swarmMembers: state.swarmMembers,
      seatTokens,
      lastSeenBySeat,
    });
    if (state.sigs.seats !== sig) {
      state.sigs.seats = sig;
      $('seats-count').textContent = String(seats.length);
      const canRemove = seats.length > 1;

      $('seats-list').innerHTML = seats.length
        ? seats
            .map((s, idx) => {
          const isActive = s.name === book.activeHolder;
          const isOnDeck = idx === onDeckIdx;
          const isPassed = !isActive && !isOnDeck && (postedThisRound.has(s.name) || (activeIdx > 0 && idx < activeIdx));
          const hits = hitCounts[s.name] || 0;
          const seatTok = Number(s.tokens ?? seatTokens[s.name] ?? 0) || 0;

          let statusText = 'Waiting';
          let statusCls = '';
          if (isActive) {
            statusText = 'Holding Blunt';
            statusCls = ' st-holding';
          } else if (isOnDeck) {
            statusText = 'On Deck';
            statusCls = ' st-ondeck';
          } else if (isPassed) {
            statusText = 'Passed';
            statusCls = ' st-passed';
          }

          return `
            <div class="seat-row${isActive ? ' active' : ''}" role="listitem">
              ${renderAvatarHtml(s.name, s.icon, { active: isActive })}
              <div class="seat-info">
                <div class="seat-name-line">
                  <span class="seat-name">${esc(s.name)}</span>
                  <span class="seat-hits">${esc(hits)} ${hits === 1 ? 'hit' : 'hits'}</span>
                  ${seatTok > 0 ? `<span class="seat-hits tabular" title="Tokens crunched by ${esc(s.name)}">${esc(fmtTokens(seatTok))} tok</span>` : ''}
                  ${lastSeenBySeat[s.name] ? `<span class="seat-hits tabular">${esc(fmtTime(lastSeenBySeat[s.name]))}</span> ${renderAgeSpan(lastSeenBySeat[s.name])}` : ''}
                </div>
                <div class="seat-role">${esc(s.role)}</div>
              </div>
              <div class="seat-right">
                <span class="seat-status${statusCls}">${esc(statusText)}</span>
                ${isActive ? '' : `<button type="button" class="btn sm" data-pass-seat="${esc(s.name)}">Pass</button>`}
                ${canRemove ? `<button type="button" class="seat-rm" data-remove-seat="${esc(s.name)}" title="Remove seat" aria-label="Remove ${esc(s.name)}">x</button>` : ''}
              </div>
            </div>
          `;
        })
            .join('')
        : '<p class="empty-note">No seats configured yet.</p>';
    }

    const seatNamesSig = JSON.stringify(seats.map((s) => s.name));
    if (state.sigs.composerSeats !== seatNamesSig) {
      state.sigs.composerSeats = seatNamesSig;
      const sel = $('comp-seat');
      const prev = sel.value;
      sel.innerHTML = seats
        .map((s) => `<option value="${esc(s.name)}">${esc(s.name)}</option>`)
        .join('');
      if (prev && seats.some((s) => s.name === prev)) {
        sel.value = prev;
      } else if (book.activeHolder && seats.some((s) => s.name === book.activeHolder)) {
        sel.value = book.activeHolder;
      }
    }
  }

  function currentSeshDurationMs() {
    if (!state.isActive || !state.seshSyncedAt) return state.seshBaseMs;
    return state.seshBaseMs + Math.max(0, Date.now() - state.seshSyncedAt);
  }

  function updateSeshDurationDom() {
    const el = $('sesh-duration-val');
    if (!el) return;
    const next = fmtDuration(currentSeshDurationMs());
    if (el.textContent !== next) {
      el.textContent = next;
    }
  }

  function syncSeshTicker(shouldTick) {
    if (shouldTick && !document.hidden) {
      if (!seshTickTimer) {
        seshTickTimer = setInterval(updateSeshDurationDom, 1000);
      }
    } else if (seshTickTimer) {
      clearInterval(seshTickTimer);
      seshTickTimer = null;
    }
  }

  function renderTargetBar(book, tele) {
    const bar = book.targetBar || { label: 'Target Bar', current: '', target: '', status: 'grinding' };
    const johnCount = (book.entries || []).filter(
      (e) => e.kind === 'john' || e.kind === 'john-of-all-johns'
    ).length;
    const crownedCount = (book.entries || []).filter((e) => e.kind === 'john-of-all-johns').length;

    const sig = JSON.stringify({
      bar,
      johnCount,
      crownedCount,
      entries: (book.entries || []).length,
    });
    if (state.sigs.targetBar !== sig) {
      state.sigs.targetBar = sig;

      $('target-label').textContent = bar.label || 'Target Bar';
      for (const pill of document.querySelectorAll('#target-pills .bar-pill')) {
        pill.classList.toggle('active', pill.dataset.barStatus === bar.status);
      }

      $('target-bar-body').innerHTML = `
        <div class="metric-box">
          <div class="metric-k">Current</div>
          <div class="metric-v">${esc(bar.current || '-')}</div>
        </div>
        <div class="metric-box">
          <div class="metric-k">Target</div>
          <div class="metric-v">${esc(bar.target || '-')}</div>
        </div>
      `;

      $('sesh-strip').innerHTML = `
        <span class="sesh-stat">Sesh: <strong id="sesh-duration-val">${esc(fmtDuration(currentSeshDurationMs()))}</strong></span>
        <span class="sesh-stat">Johns: <strong>${esc(johnCount)}</strong> (${esc(crownedCount)} crowned)</span>
        <span class="sesh-stat">Entries: <strong>${esc((book.entries || []).length)}</strong></span>
      `;
    } else {
      updateSeshDurationDom();
    }
  }

  function renderSwarmEntryCard(m) {
    const author = m.agent || 'unknown';
    const memberRole = state.swarmMembers?.[author]?.role || '';
    const icon = String(author).slice(0, 1).toUpperCase() || '?';
    return `
              <article class="entry swarm-entry">
                ${renderAvatarHtml(author, icon, { sm: true })}
                <div class="entry-body">
                  <div class="entry-head">
                    <div class="entry-meta">
                      <span class="entry-seat">${esc(author)}</span>
                      ${m.kind ? `<span class="kind-tag kind-swarm">${esc(m.kind)}</span>` : ''}
                      ${m.seq ? `<span class="tabular">#${esc(m.seq)}</span>` : ''}
                      ${m.time ? `<span class="tabular">${esc(fmtTime(m.time))}</span> ${renderAgeSpan(m.time)}` : ''}
                      ${memberRole ? `<span class="swarm-role">${esc(memberRole)}</span>` : ''}
                    </div>
                  </div>
                  <div class="entry-text">${esc(m.text)}</div>
                </div>
              </article>
            `;
  }

  function renderBookEntryCard(book, e) {
    const isCrowned = e.kind === 'john-of-all-johns';
    const icon = getSeatIcon(book, e.seat);
    return `
          <article class="entry${isCrowned ? ' crowned' : ''}">
            ${renderAvatarHtml(e.seat, icon, { sm: true, active: isCrowned })}
            <div class="entry-body">
              <div class="entry-head">
                <div class="entry-meta">
                  <span class="entry-seat">${esc(e.seat)}</span>
                  <span class="kind-tag kind-${esc(e.kind)}">${esc(e.kind)}</span>
                  <span class="tabular">R${esc(e.round)}</span>
                  <span class="tabular">${esc(e.id)}</span>
                  ${e.timestamp ? `<span class="tabular">${esc(fmtTime(e.timestamp))}</span> ${renderAgeSpan(e.timestamp)}` : ''}
                </div>
                <button type="button" class="crown-btn${isCrowned ? ' active' : ''}" data-crown-id="${esc(e.id)}" data-uncrown="${isCrowned ? '1' : '0'}">${isCrowned ? 'Crowned' : 'Crown'}</button>
              </div>
              ${e.title ? `<div class="entry-title">${esc(e.title)}</div>` : ''}
              <div class="entry-text">${esc(e.text)}</div>
            </div>
          </article>
        `;
  }

  function sortNewestFirst(list, getTs) {
    return list
      .map((item, idx) => ({ item, idx, ms: parseTimestampMs(getTs(item)) }))
      .sort((a, b) => {
        if (b.ms !== a.ms) return b.ms - a.ms;
        return b.idx - a.idx;
      })
      .map((x) => x.item);
  }

  function renderFeed(book) {
    const entries = book.entries || [];
    const swarmBoard = filterHotboxSwarmBoard(state.swarmBoard, book);
    const hasEntries = entries.length > 0;
    const usingSwarmFallback = !hasEntries && swarmBoard.length > 0;
    const filtered = hasEntries
      ? entries.filter((e) => state.filter === 'all' || e.kind === state.filter)
      : [];
    let latestEntryMs = 0;
    for (const e of entries) {
      const ms = parseTimestampMs(e?.timestamp);
      if (ms > latestEntryMs) latestEntryMs = ms;
    }
    const newerSwarmMessages =
      hasEntries && state.filter === 'all' && swarmBoard.length > 0
        ? swarmBoard.filter((m) => {
            const ms = parseTimestampMs(m?.time);
            return ms > 0 && ms > latestEntryMs;
          })
        : [];
    const sig = JSON.stringify({
      filter: state.filter,
      hasEntries,
      entries: filtered,
      swarmBoard: usingSwarmFallback ? swarmBoard : newerSwarmMessages,
      swarmMembers: usingSwarmFallback || newerSwarmMessages.length > 0 ? state.swarmMembers : {},
    });
    if (state.sigs.feed === sig) return;
    state.sigs.feed = sig;

    for (const pill of document.querySelectorAll('#filter-pills .filter-pill')) {
      pill.classList.toggle('active', pill.dataset.filter === state.filter);
    }

    if (!hasEntries) {
      if (usingSwarmFallback && state.filter === 'all') {
        const header =
          '<p class="feed-fallback-head">Showing swarm board messages because this conversation has no John Book entries yet.</p>';
        const items = sortNewestFirst(swarmBoard, (m) => m?.time)
          .map(renderSwarmEntryCard)
          .join('');
        $('feed').innerHTML = header + items;
        return;
      }
      if (usingSwarmFallback) {
        $('feed').innerHTML =
          '<p class="empty-note">No John Book entries match this filter yet. Select All to view swarm board messages.</p>';
        return;
      }
      $('feed').innerHTML = '<p class="empty-note">No board entries or swarm messages yet.</p>';
      return;
    }

    if (!filtered.length) {
      $('feed').innerHTML = '<p class="empty-note">No entries match this filter yet.</p>';
      return;
    }

    // Show newest live swarm messages ahead of older John Book entries so
    // active sessions do not appear stuck on entries from previous days.
    const liveSwarmHtml = newerSwarmMessages.length
      ? '<p class="feed-fallback-head">Live swarm board activity newer than the latest John Book entry.</p>' +
        sortNewestFirst(newerSwarmMessages, (m) => m?.time)
          .map(renderSwarmEntryCard)
          .join('')
      : '';
    const bookHtml = sortNewestFirst(filtered, (e) => e?.timestamp)
      .map((e) => renderBookEntryCard(book, e))
      .join('');
    $('feed').innerHTML = liveSwarmHtml + bookHtml;
  }

  function renderNotes(book) {
    const crowned = (book.entries || []).filter((e) => e.kind === 'john-of-all-johns');
    const johns = (book.entries || []).filter(
      (e) => e.kind === 'john' || e.kind === 'john-of-all-johns'
    );
    const dreNotes = (book.entries || []).filter((e) => e.kind === 'note' || e.seat === 'dre');
    const spurts = book.dispatchedBuilders || [];

    const sig = JSON.stringify({
      crowned,
      johns,
      dreNotes,
      spurts,
      swarmMembers: state.swarmMembers,
    });
    if (state.sigs.notes !== sig) {
      state.sigs.notes = sig;

      const hasAnyNotes = crowned.length + johns.length + dreNotes.length + spurts.length > 0;
      const notesEmpty = $('notes-empty');
      if (notesEmpty) {
        notesEmpty.classList.toggle('hidden', hasAnyNotes);
      }

      $('spotlight-count').textContent = String(crowned.length);
      $('spotlight-body').innerHTML = crowned.length
        ? crowned
            .slice()
            .reverse()
            .map(
              (e) => `
              <article class="spotlight-item">
                ${renderAvatarHtml(e.seat, getSeatIcon(book, e.seat), { sm: true, active: true })}
                <div class="compact-item-body">
                  <div class="compact-item-head">
                    <span><strong>${esc(e.seat)}</strong> | R${esc(e.round)} | ${esc(e.id)}</span>
                    <span class="tabular">${esc(fmtTime(e.timestamp))}</span> ${renderAgeSpan(e.timestamp)}
                  </div>
                  ${e.title ? `<div class="entry-title">${esc(e.title)}</div>` : ''}
                  <div class="entry-text">${esc(e.text)}</div>
                </div>
              </article>`
            )
            .join('')
        : '<p class="empty-note">No John of all Johns crowned yet. Crown a breakthrough on the Board tab.</p>';

      $('johns-count').textContent = String(johns.length);
      $('johns-list').innerHTML = johns.length
        ? johns
            .map(
              (e) => `
              <div class="compact-item">
                ${renderAvatarHtml(e.seat, getSeatIcon(book, e.seat), { sm: true })}
                <div class="compact-item-body">
                  <div class="compact-item-head">
                    <span><strong>${esc(e.seat)}</strong> | <span class="kind-tag kind-${esc(e.kind)}">${esc(e.kind)}</span> | R${esc(e.round)}</span>
                    <span class="tabular">${esc(e.id)}${e.timestamp ? ` · ${esc(fmtTime(e.timestamp))}` : ''} ${renderAgeSpan(e.timestamp)}</span>
                  </div>
                  ${e.title ? `<div class="entry-title">${esc(e.title)}</div>` : ''}
                  <div class="entry-text">${esc(e.text)}</div>
                </div>
              </div>`
            )
            .join('')
        : '<p class="empty-note">No johns whipped out yet.</p>';

      $('dre-notes-count').textContent = String(dreNotes.length);
      $('dre-notes-list').innerHTML = dreNotes.length
        ? dreNotes
            .map(
              (e) => `
              <div class="compact-item">
                ${renderAvatarHtml(e.seat, getSeatIcon(book, e.seat), { sm: true })}
                <div class="compact-item-body">
                  <div class="compact-item-head">
                    <span><strong>${esc(e.seat)}</strong> | ${esc(e.kind)} | R${esc(e.round)}</span>
                    <span class="tabular">${esc(fmtTime(e.timestamp))}</span> ${renderAgeSpan(e.timestamp)}
                  </div>
                  ${e.title ? `<div class="entry-title">${esc(e.title)}</div>` : ''}
                  <div class="entry-text">${esc(e.text)}</div>
                </div>
              </div>`
            )
            .join('')
        : '<p class="empty-note">No structured notes from dre yet.</p>';

      $('spurts-count').textContent = String(spurts.length);
      $('spurts-wrap').innerHTML = spurts.length
        ? `
          <table class="spurts-table">
            <thead>
              <tr>
                <th>Builder</th>
                <th>John</th>
                <th>Status</th>
                <th>Model</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              ${spurts
                .map((b) => {
                  const liveStatus = state.swarmMembers[b.name]?.status || b.status || 'working';
                  return `
                    <tr>
                      <td><code>${esc(b.name)}</code></td>
                      <td>${esc(b.johnTitle || '-')}</td>
                      <td><span class="status-chip${liveStatus === 'working' ? ' working' : ''}">${esc(liveStatus)}</span></td>
                      <td><code>${esc(b.model || 'default')}</code></td>
                      <td class="tabular">${esc(fmtTime(b.timestamp))} ${renderAgeSpan(b.timestamp)}</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        `
        : '<p class="empty-note">No Swarm Spurts dispatched yet.</p>';
    }

    const jsonText = JSON.stringify({ book, telemetry: state.telemetry || null }, null, 2);
    if (state.sigs.json !== jsonText) {
      state.sigs.json = jsonText;
      $('json-pre').innerHTML = `<code>${esc(jsonText)}</code>`;
    }
  }

  function renderAll() {
    if (!state.book) return;
    if (!state.loaded) {
      state.loaded = true;
      $('loading').classList.add('hidden');
      $('app').classList.remove('hidden');
      if (smokeController) {
        smokeController.init();
        smokeController.resize();
      }
    }
    const tele = getTelemetry(state.book);
    state.isActive = tele.isActive;
    state.seshBaseMs = tele.seshDurationMs;
    state.seshSyncedAt = Date.now();
    syncSeshTicker(tele.isActive);

    renderHeader(state.book, tele);
    renderBluntBanner(tele);
    renderGraph(state.book, tele);
    renderQuickActions(tele);
    renderTelemetry(tele);
    renderSeats(state.book, tele);
    renderTargetBar(state.book, tele);
    renderFeed(state.book);
    renderNotes(state.book);
  }

  function applyPayload(payload, headerEtag = '') {
    if (!payload || payload.ok === false) return true;
    if (typeof payload.cssVersion === 'number' && payload.cssVersion > 0) {
      if (state.cssVersion && state.cssVersion !== payload.cssVersion) {
        const link = document.querySelector('link[rel="stylesheet"][href^="/styles.css"]');
        if (link) link.setAttribute('href', `/styles.css?v=${payload.cssVersion}`);
      }
      state.cssVersion = payload.cssVersion;
    }
    if (typeof payload.jsVersion === 'number' && payload.jsVersion > 0) {
      if (state.jsVersion && state.jsVersion !== payload.jsVersion) {
        window.location.reload();
        return true;
      }
      state.jsVersion = payload.jsVersion;
    }
    const incomingConvId = typeof payload.convId === 'string' ? payload.convId.trim() : '';
    // Lock onto the first fallback conversationId returned by the backend so later polls stay pinned.
    if (incomingConvId && !state.convId) {
      state.convId = incomingConvId;
    }
    if (typeof payload.exists === 'boolean') state.exists = payload.exists;
    const nextEtag =
      (typeof payload.etag === 'string' && payload.etag.trim()) ||
      (typeof headerEtag === 'string' && headerEtag.trim()) ||
      '';
    if (nextEtag) state.etag = nextEtag;
    if (payload.unchanged && !payload.data) {
      // Never let an unchanged/304 response leave the UI unrendered on cold start.
      if (!state.book || !state.loaded) {
        state.etag = '';
        return false;
      }
      return true;
    }
    const prevBook = state.book;
    const prevEntriesCount = Array.isArray(prevBook?.entries) ? prevBook.entries.length : 0;
    const prevHolder = prevBook?.activeHolder || '';
    const prevRound = Number(prevBook?.round || 0);
    const prevSwarmHead = Number(state.swarmHead || 0);
    const hadLoaded = Boolean(state.loaded && prevBook);

    if (payload.data) state.book = payload.data;
    if (payload.telemetry && typeof payload.telemetry === 'object') {
      state.telemetry = payload.telemetry;
    }
    if (payload.swarmMembers && typeof payload.swarmMembers === 'object') {
      state.swarmMembers = payload.swarmMembers;
    }
    if (typeof payload.swarmHead === 'number') {
      state.swarmHead = payload.swarmHead;
    }
    if (Array.isArray(payload.swarmBoard)) {
      state.swarmBoard = payload.swarmBoard;
    }
    renderAll();

    if (smokeController) {
      const nextEntries = Array.isArray(state.book?.entries) ? state.book.entries : [];
      const nextHolder = state.book?.activeHolder || '';
      const nextRound = Number(state.book?.round || 0);
      const nextSwarmHead = Number(state.swarmHead || 0);
      if (!hadLoaded) {
        if (state.telemetry?.isActive) smokeController.puff(0.45);
      } else if (nextEntries.length > prevEntriesCount) {
        const added = nextEntries.slice(prevEntriesCount);
        const hasCrown = added.some((e) => e && e.kind === 'john-of-all-johns');
        smokeController.puff(hasCrown ? 1.45 : 1.0);
      } else if (nextRound > prevRound) {
        smokeController.puff(1.45);
      } else if (nextHolder && nextHolder !== prevHolder) {
        smokeController.puff(0.85);
      } else if (nextSwarmHead > prevSwarmHead) {
        smokeController.puff(0.7);
      }
    }
    return true;
  }

  function markPollSucceeded(liveMode) {
    lastPollSuccessAt = Date.now();
    watchdogBaseAt = lastPollSuccessAt;
    shortPollingUntilSuccess = false;
    setLive(true, liveMode);
  }

  async function poll(isBackground = true, forceFull = false, liveMode = 'fallback') {
    const qs = new URLSearchParams();
    const convId = currentConvId();
    if (convId) qs.set('conversationId', convId);
    if (state.etag && !forceFull && state.loaded && state.book) {
      qs.set('etag', state.etag);
    }
    const url = `/api/john-book${qs.toString() ? `?${qs.toString()}` : ''}`;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) activeAbort = controller;
    const init = {
      method: 'GET',
      ...(isBackground ? { headers: { 'X-Sidecar-Background-Poll': '1' } } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    };
    const res = await fetchRawJson(url, init, POLL_TIMEOUT_MS);
    if (activeAbort === controller) activeAbort = null;
    if (res.aborted && !res.timedOut) {
      return { ok: false, aborted: true, timedOut: false };
    }
    if ((res.ok || res.status === 304) && res.payload && res.payload.ok !== false) {
      const rendered = applyPayload(res.payload, res.etag);
      if (!rendered) {
        if (!forceFull) {
          return poll(isBackground, true, liveMode);
        }
        setLive(false, 'reconnecting');
        return { ok: false, aborted: false, timedOut: false };
      }
      markPollSucceeded(liveMode);
      return { ok: true, aborted: false, timedOut: false };
    }
    setLive(false, res.timedOut ? 'reconnecting' : 'offline');
    return { ok: false, aborted: false, timedOut: Boolean(res.timedOut) };
  }

  function clearRestartTimer() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  }

  function abortActiveRequest() {
    if (!activeAbort) return;
    const ctrl = activeAbort;
    activeAbort = null;
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors on already-settled requests.
    }
  }

  function sleepCancellable(ms) {
    return new Promise((resolve) => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (retryResolve) {
        const prev = retryResolve;
        retryResolve = null;
        prev();
      }
      retryResolve = resolve;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        const fn = retryResolve;
        retryResolve = null;
        if (fn) fn();
      }, ms);
    });
  }

  function stopLiveLoop() {
    activeLoopToken += 1;
    loopRunning = false;
    clearRestartTimer();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (retryResolve) {
      const fn = retryResolve;
      retryResolve = null;
      fn();
    }
    abortActiveRequest();
  }

  function scheduleLoopRestart(delayMs = LOOP_RESTART_DELAY_MS) {
    if (pageUnloading || document.hidden || restartTimer) return;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (pageUnloading || document.hidden || loopRunning) return;
      startLiveLoop(true);
    }, delayMs);
  }

  function stopWatchdog() {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  }

  let ageTickTimer = null;

  function startWatchdog() {
    if (!ageTickTimer) {
      ageTickTimer = setInterval(() => {
        if (!document.hidden) updateRelativeAgesDom();
      }, 1000);
    }
    if (watchdogTimer) return;
    watchdogTimer = setInterval(() => {
      updateRelativeAgesDom();
      if (pageUnloading || document.hidden) return;
      if (!loopRunning && !restartTimer) {
        watchdogBaseAt = Date.now();
        startLiveLoop(true);
        return;
      }
      const base = lastPollSuccessAt > watchdogBaseAt ? lastPollSuccessAt : watchdogBaseAt;
      if (Date.now() - base <= WATCHDOG_TIMEOUT_MS) return;
      // No successful poll completed within ~20s while visible: abort and recover via short polling.
      abortActiveRequest();
      setLive(false, 'reconnecting');
      shortPollingUntilSuccess = true;
      waitUnsupported = true;
      fallbackPollsSinceWaitCheck = 0;
      consecutiveUnchangedWaits = 0;
      consecutiveFastUnchanged = 0;
      watchdogBaseAt = Date.now();
      startLiveLoop(true);
    }, WATCHDOG_INTERVAL_MS);
  }

  async function runLiveLoop(token, syncFirst) {
    try {
      if (syncFirst || !state.loaded || !state.etag) {
        const initialMode = document.hidden
          ? 'hidden'
          : shortPollingUntilSuccess || waitUnsupported
            ? 'fallback'
            : 'live';
        const initialRes = await poll(!state.loaded ? false : true, false, initialMode);
        if (token !== activeLoopToken) return;
        if (!initialRes.ok) {
          if (initialRes.timedOut) {
            shortPollingUntilSuccess = true;
            waitUnsupported = true;
            fallbackPollsSinceWaitCheck = 0;
          }
          await sleepCancellable(document.hidden ? HIDDEN_POLL_MS : FALLBACK_POLL_MS);
          if (token !== activeLoopToken) return;
        }
      }

      while (token === activeLoopToken) {
        try {
          // Aux panes are often unfocused/hidden; slow-poll instead of stopping so updates still land.
          if (document.hidden) {
            await sleepCancellable(HIDDEN_POLL_MS);
            if (token !== activeLoopToken) return;
            await poll(true, false, 'hidden');
            continue;
          }

          if (!state.etag || !state.loaded || !state.book) {
            const res = await poll(
              true,
              false,
              shortPollingUntilSuccess || waitUnsupported ? 'fallback' : 'live'
            );
            if (token !== activeLoopToken) return;
            if (!res.ok || !state.etag) {
              await sleepCancellable(FALLBACK_POLL_MS);
            }
            continue;
          }

          if (shortPollingUntilSuccess || waitUnsupported) {
            await sleepCancellable(FALLBACK_POLL_MS);
            if (token !== activeLoopToken) return;
            if (!shortPollingUntilSuccess) {
              fallbackPollsSinceWaitCheck += 1;
              if (fallbackPollsSinceWaitCheck >= WAIT_RETRY_EVERY) {
                fallbackPollsSinceWaitCheck = 0;
                waitUnsupported = false;
                consecutiveWaitFailures = 0;
                consecutiveFastUnchanged = 0;
                consecutiveUnchangedWaits = 0;
              } else {
                await poll(true, false, 'fallback');
                continue;
              }
            } else {
              await poll(true, false, 'fallback');
              continue;
            }
          }

          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          activeAbort = controller;

          const qs = new URLSearchParams();
          const convId = currentConvId();
          if (convId) qs.set('conversationId', convId);
          if (state.etag) qs.set('etag', state.etag);
          qs.set('timeout', String(WAIT_TIMEOUT_MS));
          const url = `/api/john-book/wait?${qs.toString()}`;
          const init = {
            method: 'GET',
            headers: { 'X-Sidecar-Background-Poll': '1' },
            ...(controller ? { signal: controller.signal } : {}),
          };

          const startedAt = Date.now();
          const res = await fetchRawJson(url, init, WAIT_SAFETY_TIMEOUT_MS);
          if (activeAbort === controller) activeAbort = null;
          if (token !== activeLoopToken) return;

          // Never count externally cancelled requests as failures.
          if (res.aborted && !res.timedOut) {
            continue;
          }

          if ((res.status === 200 || res.status === 304) && res.payload && res.payload.ok !== false) {
            const elapsedMs = Date.now() - startedAt;
            const rendered = applyPayload(res.payload, res.etag);
            if (!rendered) {
              const recovery = await poll(true, true, 'live');
              if (token !== activeLoopToken) return;
              if (!recovery.ok) {
                await sleepCancellable(FALLBACK_POLL_MS);
              }
              continue;
            }

            if (res.payload.unchanged) {
              if (elapsedMs < 250) {
                consecutiveFastUnchanged += 1;
                if (consecutiveFastUnchanged >= MAX_CONSECUTIVE_FAST_UNCHANGED) {
                  waitUnsupported = true;
                  shortPollingUntilSuccess = true;
                  fallbackPollsSinceWaitCheck = 0;
                  consecutiveFastUnchanged = 0;
                  consecutiveUnchangedWaits = 0;
                  setLive(false, 'reconnecting');
                  await poll(true, true, 'fallback');
                  await sleepCancellable(FALLBACK_POLL_MS);
                  continue;
                }
                await sleepCancellable(500);
                continue;
              }
              consecutiveFastUnchanged = 0;
              consecutiveUnchangedWaits += 1;
              if (consecutiveUnchangedWaits >= MAX_CONSECUTIVE_UNCHANGED_WAITS) {
                consecutiveUnchangedWaits = 0;
                const fullRes = await poll(true, true, 'live');
                if (token !== activeLoopToken) return;
                if (!fullRes.ok) {
                  await sleepCancellable(FALLBACK_POLL_MS);
                }
                continue;
              }
            } else {
              consecutiveFastUnchanged = 0;
              consecutiveUnchangedWaits = 0;
            }

            waitUnsupported = false;
            consecutiveWaitFailures = 0;
            fallbackPollsSinceWaitCheck = 0;
            markPollSucceeded('live');
            continue;
          }

          if (res.status === 404 || res.status === 405 || res.status === 501) {
            waitUnsupported = true;
            consecutiveWaitFailures = 0;
            fallbackPollsSinceWaitCheck = 0;
            await poll(true, false, 'fallback');
            continue;
          }

          // Proxy timeout, client safety timeout, or transport drop: fall back to 1.5s polling.
          consecutiveWaitFailures += 1;
          if (res.timedOut || consecutiveWaitFailures >= WAIT_FAILURES_BEFORE_FALLBACK) {
            waitUnsupported = true;
            shortPollingUntilSuccess = true;
            fallbackPollsSinceWaitCheck = 0;
            setLive(false, 'reconnecting');
          }
          await sleepCancellable(FALLBACK_POLL_MS);
          if (token !== activeLoopToken) return;
          await poll(true, false, 'fallback');
        } catch (err) {
          console.warn('Hotbox live loop iteration error:', err);
          setLive(false, 'reconnecting');
          shortPollingUntilSuccess = true;
          waitUnsupported = true;
          fallbackPollsSinceWaitCheck = 0;
          await sleepCancellable(FALLBACK_POLL_MS);
        }
      }
    } finally {
      if (token === activeLoopToken) {
        loopRunning = false;
      }
      if (!pageUnloading && !document.hidden && !loopRunning) {
        scheduleLoopRestart(LOOP_RESTART_DELAY_MS);
      }
    }
  }

  function startLiveLoop(syncFirst = false) {
    if (pageUnloading) return;
    stopLiveLoop();
    const token = activeLoopToken;
    loopRunning = true;
    startWatchdog();
    runLiveLoop(token, syncFirst).catch((err) => {
      console.warn('Hotbox live loop exited unexpectedly:', err);
      if (token === activeLoopToken) {
        loopRunning = false;
      }
      if (!pageUnloading && !document.hidden && !loopRunning) {
        setLive(false, 'reconnecting');
        scheduleLoopRestart(LOOP_RESTART_DELAY_MS);
      }
    });
  }

  // ---------- In the Blunt inline editor ----------
  function openBluntEditor() {
    if (!state.book) return;
    const tele = getTelemetry(state.book);
    state.editingBlunt = true;
    $('blunt-display').classList.add('hidden');
    $('blunt-form').classList.remove('hidden');
    const input = $('blunt-input');
    input.value = tele.inTheBlunt;
    input.focus();
    input.select();
  }

  function closeBluntEditor() {
    state.editingBlunt = false;
    $('blunt-form').classList.add('hidden');
    $('blunt-display').classList.remove('hidden');
    if (state.book) {
      state.sigs.blunt = '';
      renderBluntBanner(getTelemetry(state.book));
    }
  }

  $('blunt-display').addEventListener('click', openBluntEditor);
  $('blunt-cancel').addEventListener('click', closeBluntEditor);
  $('blunt-input').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeBluntEditor();
    }
  });
  $('blunt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('blunt-input').value.trim();
    if (!text) {
      closeBluntEditor();
      return;
    }
    const ok = await postAction({ action: 'setInTheBlunt', text }, 'Updated In the Blunt');
    if (ok) closeBluntEditor();
  });

  // ---------- event wiring ----------
  $('btn-refresh').addEventListener('click', async () => {
    stopLiveLoop();
    waitUnsupported = false;
    shortPollingUntilSuccess = false;
    consecutiveWaitFailures = 0;
    consecutiveUnchangedWaits = 0;
    consecutiveFastUnchanged = 0;
    fallbackPollsSinceWaitCheck = 0;
    watchdogBaseAt = Date.now();
    resetRenderSigs();
    try {
      const res = await poll(false, true, 'live');
      if (res.ok) {
        showToast('Refreshed Hotbox');
      } else {
        showToast('Refresh failed, reconnecting', true);
      }
    } catch (err) {
      showToast(err?.message || 'Refresh failed', true);
    } finally {
      if (!pageUnloading) {
        startLiveLoop(false);
      }
    }
  });

  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  $('graph-wrap').addEventListener('click', (e) => {
    const node = e.target.closest('.svg-seat[data-seat]');
    if (!node) return;
    const target = node.dataset.seat;
    postAction({ action: 'pass', to: target, seat: target });
  });

  $('graph-wrap').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const node = e.target.closest('.svg-seat[data-seat]');
    if (!node) return;
    e.preventDefault();
    const target = node.dataset.seat;
    postAction({ action: 'pass', to: target, seat: target });
  });

  $('btn-pass').addEventListener('click', () => {
    if (smokeController) smokeController.puff(0.85);
    postAction({ action: 'pass' });
  });
  $('btn-hold').addEventListener('click', () => postAction({ action: 'hold' }));
  $('btn-puff').addEventListener('click', () => {
    if (smokeController) smokeController.puff(1.1);
    postAction({ action: 'puff' }, 'Took a puff');
  });
  $('btn-ash').addEventListener('click', () => postAction({ action: 'ash' }, 'Ashed context'));
  $('btn-next-round').addEventListener('click', () => postAction({ action: 'nextRound' }));

  function setAddSeatOpen(open) {
    const form = $('add-seat-form');
    const toggle = $('btn-toggle-add-seat');
    form.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.classList.toggle('is-active', open);
    if (open) $('seat-name').focus();
  }

  $('btn-toggle-add-seat').addEventListener('click', () => {
    const isHidden = $('add-seat-form').classList.contains('hidden');
    setAddSeatOpen(isHidden);
  });
  $('btn-cancel-add-seat').addEventListener('click', () => setAddSeatOpen(false));

  $('add-seat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameEl = $('seat-name');
    const roleEl = $('seat-role');
    const iconEl = $('seat-icon');
    const name = nameEl.value.trim().toLowerCase();
    if (!name) return;
    const ok = await postAction(
      {
        action: 'addSeat',
        name,
        role: roleEl.value.trim(),
        icon: iconEl.value.trim(),
      },
      `Added seat ${name}`
    );
    if (ok) {
      nameEl.value = '';
      roleEl.value = '';
      iconEl.value = '';
      setAddSeatOpen(false);
    }
  });

  $('seats-list').addEventListener('click', (e) => {
    const passBtn = e.target.closest('[data-pass-seat]');
    if (passBtn) {
      const target = passBtn.dataset.passSeat;
      postAction({ action: 'pass', to: target, seat: target });
      return;
    }
    const rmBtn = e.target.closest('[data-remove-seat]');
    if (rmBtn) {
      postAction({ action: 'removeSeat', name: rmBtn.dataset.removeSeat });
    }
  });

  $('target-pills').addEventListener('click', (e) => {
    const btn = e.target.closest('.bar-pill[data-bar-status]');
    if (!btn) return;
    postAction({ action: 'setTargetBar', status: btn.dataset.barStatus });
  });

  $('filter-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('.filter-pill[data-filter]');
    if (!pill) return;
    state.filter = pill.dataset.filter;
    if (state.book) renderFeed(state.book);
  });

  $('feed').addEventListener('click', (e) => {
    const btn = e.target.closest('.crown-btn[data-crown-id]');
    if (!btn) return;
    postAction({
      action: 'crown',
      id: btn.dataset.crownId,
      uncrown: btn.dataset.uncrown === '1',
    });
  });

  $('composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const seat = $('comp-seat').value;
    const kind = $('comp-kind').value;
    const titleEl = $('comp-title');
    const textEl = $('comp-text');
    const text = textEl.value.trim();
    if (!text) return;
    const ok = await postAction({
      action: 'append',
      seat,
      kind,
      title: titleEl.value.trim(),
      text,
    });
    if (ok) {
      titleEl.value = '';
      textEl.value = '';
    }
  });

  $('btn-copy-json').addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!state.book) return;
    const text = JSON.stringify({ book: state.book, telemetry: state.telemetry || null }, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied JSON to clipboard');
    } catch {
      showToast('Clipboard copy failed', true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (smokeController) smokeController.syncPause();
    if (document.hidden) {
      // Keep background updates running at a slower cadence instead of stopping the loop.
      syncSeshTicker(false);
      startLiveLoop(false);
    } else {
      pageUnloading = false;
      watchdogBaseAt = Date.now();
      syncSeshTicker(state.isActive);
      updateSeshDurationDom();
      startLiveLoop(true);
    }
  });

  window.addEventListener('pageshow', () => {
    pageUnloading = false;
    watchdogBaseAt = Date.now();
    if (smokeController) {
      smokeController.syncPause();
      smokeController.resize();
    }
    if (!loopRunning && !document.hidden) {
      startLiveLoop(true);
    }
  });
  window.addEventListener('pagehide', () => {
    pageUnloading = true;
    stopWatchdog();
    stopLiveLoop();
    syncSeshTicker(false);
    if (smokeController) smokeController.stop();
  });
  window.addEventListener('beforeunload', () => {
    pageUnloading = true;
    stopWatchdog();
    stopLiveLoop();
    syncSeshTicker(false);
    if (smokeController) smokeController.stop();
  });

  // Initial load + start instant live loop
  startLiveLoop(true);
})();
