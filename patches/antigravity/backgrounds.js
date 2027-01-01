(() => {
  if (typeof window.__agyBgCleanup === "function") {
    try {
      window.__agyBgCleanup();
    } catch {}
  }

  const STORAGE_KEY = "agy.customBackground.v1";
  const STORAGE_META_KEY = "agy.customBackground.meta.v1";
  const MODS_STORAGE_KEY = "agy.mods.v1";
  const HOST_ID = "agy-fx-bg-host";
  const DIM_ID = "agy-fx-bg-dim";
  const DEFAULT_HYDRATE_GUARD_MS = 4000;

  // All 63 Abstract v2 React Bits backgrounds + None + Custom Wallpaper (Image / GIF / Video).
  const OPTIONS = [
    { id: "none", title: "None", description: "Default Antigravity background with zero GPU overhead.", shader: "none" },
    { id: "custom-wallpaper", title: "Custom Wallpaper (Image / GIF / Video)", description: "Upload a local image, GIF, or video, or paste any wallpaper URL.", shader: "wallpaper" },
    { id: "threads", title: "Threads", description: "Abstract homepage flowing threads that fray apart and part around the cursor.", shader: "threads", p: [1.05, 0.6, 1.0] },
    { id: "tmobile-velvet", title: "T-Mobile Velvet", description: "Animated sweeping magenta velvet ribbons on brushed obsidian metal with a shifting platinum card-tilt sheen.", shader: "tmobile-velvet", p: [1.0, 0.42, 1.0] },
    { id: "acid-squares", title: "Acid Squares", description: "A rolling field of glossy squares that ripples under two drifting colored lights.", shader: "dither", p: [1.8, 0.22, 1.0] },
    { id: "aero-shards", title: "Aero Shards", description: "Silk ribbons of thick glass shards streaming on layered depths, catching light along their edges.", shader: "silk", p: [1.5, 0.30, 1.3] },
    { id: "antigravity", title: "Antigravity", description: "A field of particles that lifts into a glowing ring around the cursor and bursts outward on click.", shader: "2d-antigravity" },
    { id: "aurora", title: "Aurora", description: "A soft, calm aurora that flows across the top of the page and drifts toward the cursor.", shader: "aurora", p: [1.0, 0.22, 1.0] },
    { id: "balatro", title: "Balatro", description: "The swirling Balatro paint shader, with crisp pixels and a cursor that stirs the paint.", shader: "balatro", p: [1.0, 0.20, 1.0] },
    { id: "ballpit", title: "Ballpit", description: "A soft-lit pit of physics spheres that drift and react to your cursor.", shader: "2d-antigravity", p: [1.4, 0.25, 1.0] },
    { id: "beams", title: "Beams", description: "Glossy ribbons that ripple in the dark and catch the light, which follows your cursor.", shader: "beams", p: [1.0, 0.45, 1.0] },
    { id: "color-bends", title: "Color Bends", description: "Bright color bends with smooth flowing animation.", shader: "color-bends", p: [1.0, 0.22, 1.0] },
    { id: "crt-warp", title: "CRT Warp", description: "A blocky plasma glowing on a curved CRT, with real scanlines and phosphor mask.", shader: "crt-warp", p: [1.0, 0.35, 1.0] },
    { id: "dark-veil", title: "Dark Veil", description: "A silky veil of light that drifts in the dark and bends around the cursor.", shader: "dark-veil", p: [1.0, 0.18, 1.0] },
    { id: "dither", title: "Dither", description: "Retro dithered waves with Bayer 4x4 patterns, palettes and cursor trails.", shader: "dither", p: [1.0, 0.16, 1.0] },
    { id: "dot-field", title: "Dot Field", description: "A gradient dot field seen through a lens that follows the cursor.", shader: "2d-dots", p: [1.0, 0.25, 1.0] },
    { id: "dot-grid", title: "Dot Grid", description: "A springy dot grid that the cursor flicks and drags through like jelly.", shader: "2d-dots", p: [1.3, 0.35, 1.0] },
    { id: "faulty-terminal", title: "Faulty Terminal", description: "A flickering CRT terminal of glowing glyphs with phosphor trails under the cursor.", shader: "crt-warp", p: [1.8, 0.50, 1.2] },
    { id: "ferrofluid", title: "Ferrofluid", description: "A glossy sea of magnetic fluid where swells of spikes roll in under the cursor.", shader: "liquid-chrome", p: [1.5, 0.32, 1.2] },
    { id: "floating-lines", title: "Floating Lines", description: "Ribbons of fine glowing lines that drift in waves and part around the cursor.", shader: "waves", p: [1.2, 0.45, 1.0] },
    { id: "flux-lines", title: "Flux Lines", description: "Glowing flux lines tracing a churning magnetic fluid around the cursor.", shader: "waves", p: [1.6, 0.60, 1.2] },
    { id: "galaxy", title: "Galaxy", description: "Endless flight through a twinkling starfield with cursor parallax and star palettes.", shader: "galaxy", p: [1.0, 0.18, 1.0] },
    { id: "ghost-fibers", title: "Ghost Fibers", description: "Layered ribbons of fine glowing fibers that twist, fold and drift through soft depth.", shader: "silk", p: [1.8, 0.20, 0.9] },
    { id: "gradient-ascii", title: "Gradient ASCII", description: "Soft gradient glows drawn in glowing matrix cells under the cursor.", shader: "dither", p: [1.4, 0.22, 1.1] },
    { id: "gradient-blinds", title: "Gradient Blinds", description: "Satin gradient blinds lit by a spotlight that follows the cursor.", shader: "beams", p: [1.6, 0.30, 1.0] },
    { id: "gradient-waves", title: "Gradient Waves", description: "Lit satin waves rolling in from a hazy horizon with a light following the cursor.", shader: "color-bends", p: [1.4, 0.28, 1.1] },
    { id: "grainient", title: "Grainient", description: "Flowing grainy gradients you can stir with the cursor.", shader: "grainient", p: [1.0, 0.15, 1.0] },
    { id: "grid-distortion", title: "Grid Distortion", description: "Soft gradient grid that warps into shifting blocks under the cursor.", shader: "dither", p: [0.8, 0.20, 1.2] },
    { id: "grid-motion", title: "Grid Motion", description: "A tilted wall of drifting tiles that slides with the pointer and lights up where it rests.", shader: "topography", p: [1.4, 0.20, 1.1] },
    { id: "grid-scan", title: "Grid Scan", description: "A 3D grid room swept by a scanning light that follows your view.", shader: "crt-warp", p: [1.3, 0.28, 1.0] },
    { id: "hyperspeed", title: "Hyperspeed", description: "Night highway of glowing light trails warping into depth.", shader: "galaxy", p: [1.8, 0.55, 1.3] },
    { id: "iridescence", title: "Iridescence", description: "Liquid iridescent surface with shifting folds that you can stir with the cursor.", shader: "iridescence", p: [1.0, 0.25, 1.0] },
    { id: "letter-glitch", title: "Letter Glitch", description: "A calm field of glyphs that flicker, scramble and glitch in color under the cursor.", shader: "crt-warp", p: [2.0, 0.45, 1.1] },
    { id: "lightfall", title: "Lightfall", description: "Streaks of light falling down a curved tunnel, bending around the cursor.", shader: "beams", p: [1.4, 0.55, 1.2] },
    { id: "lightning", title: "Lightning", description: "Crackling, branching light arcs that bend toward the cursor.", shader: "waves", p: [2.2, 0.85, 1.3] },
    { id: "light-pillar", title: "Light Pillar", description: "A swirling pillar of light that leans toward the cursor.", shader: "dark-veil", p: [1.5, 0.28, 1.2] },
    { id: "light-rays", title: "Light Rays", description: "Volumetric light rays from the top edge, with source glow and haze.", shader: "beams", p: [0.9, 0.35, 1.1] },
    { id: "light-tunnel", title: "Light Tunnel", description: "A swirling fibre-optic tunnel where comets of light race into depth.", shader: "balatro", p: [1.5, 0.30, 1.2] },
    { id: "line-waves", title: "Line Waves", description: "Fine lines that flow in silky waves while a band of light drifts through them.", shader: "waves", p: [0.9, 0.40, 1.0] },
    { id: "liquid-chrome", title: "Liquid Chrome", description: "Soft ribbons of liquid chrome that swirl through a dark pool and ripple under the cursor.", shader: "liquid-chrome", p: [1.0, 0.26, 1.0] },
    { id: "liquid-ether", title: "Liquid Ether", description: "A glowing liquid that swirls under the cursor, colored by how fast it flows.", shader: "balatro", p: [1.2, 0.24, 1.1] },
    { id: "magic-rings", title: "Magic Rings", description: "Glowing rings that pulse outward in a wave and swell toward the cursor.", shader: "topography", p: [1.6, 0.28, 1.2] },
    { id: "magnet-lines", title: "Magnet Lines", description: "A field of magnetic lines that swing toward the cursor and ripple outward.", shader: "2d-dots", p: [1.5, 0.30, 1.0] },
    { id: "micro-slats", title: "Micro Slats", description: "A wall of tiny slats that becomes a rolling sea in perspective, with glinting crests.", shader: "silk", p: [2.0, 0.26, 1.1] },
    { id: "molten-metal", title: "Molten Metal", description: "Swirling caustic filaments with bright cores that heat up under the cursor.", shader: "plasma", p: [1.4, 0.36, 1.2] },
    { id: "orb", title: "Orb", description: "A glowing ring of swirling color that breathes and reaches toward the cursor.", shader: "dark-veil", p: [1.2, 0.24, 1.3] },
    { id: "particles", title: "Particles", description: "A drifting 3D field of particles with glow, twinkle and cursor interaction.", shader: "galaxy", p: [1.3, 0.25, 1.0] },
    { id: "pattern-waves", title: "Pattern Waves", description: "A lit halftone surface of dots and lines that moves like draped silk.", shader: "dither", p: [1.2, 0.20, 1.0] },
    { id: "pixel-blast", title: "Pixel Blast", description: "Dithered pixel clouds that drift, shimmer and light up under the cursor.", shader: "dither", p: [1.6, 0.28, 1.1] },
    { id: "pixel-snow", title: "Pixel Snow", description: "Pixel-art snowflakes drifting down in layers of depth, brushed aside by the cursor.", shader: "pixel-snow", p: [1.0, 1.0, 1.0] },
    { id: "plasma", title: "Plasma", description: "Folds of satin light twisting slowly through the dark, turning to follow the cursor.", shader: "plasma", p: [1.0, 0.30, 1.0] },
    { id: "plasma-wave", title: "Plasma Wave", description: "Two ribbons of plasma curling through each other, with soft glow and bright cores.", shader: "plasma", p: [1.5, 0.24, 1.1] },
    { id: "prism", title: "Prism", description: "Rotating prism of glowing spectral light with smooth motion.", shader: "iridescence", p: [1.4, 0.32, 1.1] },
    { id: "prismatic-burst", title: "Prismatic Burst", description: "A burst of prismatic light rays that leans toward the cursor.", shader: "beams", p: [1.5, 0.40, 1.2] },
    { id: "radar", title: "Radar", description: "A radar scope whose sweep leaves a phosphor afterglow.", shader: "topography", p: [1.2, 0.35, 1.1] },
    { id: "ripple-grid", title: "Ripple Grid", description: "A crisp grid that ripples like water, bending and lighting up as waves pass through.", shader: "topography", p: [1.1, 0.22, 1.0] },
    { id: "scanner", title: "Scanner", description: "Glowing interference lines swept by a scan beam with CRT finish.", shader: "crt-warp", p: [1.5, 0.30, 1.1] },
    { id: "shape-grid", title: "Shape Grid", description: "A drifting grid of shapes that lights up under the cursor.", shader: "2d-dots", p: [1.2, 0.25, 1.0] },
    { id: "shape-waves", title: "Shape Waves", description: "A field of shapes that brighten and grow along rolling waves.", shader: "color-bends", p: [1.6, 0.25, 1.0] },
    { id: "side-rays", title: "Side Rays", description: "Shafts of light that fan in from a corner, shimmer slowly and lean toward the cursor.", shader: "beams", p: [1.1, 0.28, 1.0] },
    { id: "silk", title: "Silk", description: "Flowing satin folds with glossy highlights that turn toward the cursor.", shader: "silk", p: [1.0, 0.24, 1.0] },
    { id: "sliced-waves", title: "Sliced Waves", description: "Waves of colored light sliced into glowing bars, seen in depth.", shader: "waves", p: [1.4, 0.35, 1.1] },
    { id: "soft-aurora", title: "Soft Aurora", description: "Soft aurora borealis shader with 3D Perlin noise and cosine gradient palettes.", shader: "aurora", p: [0.75, 0.16, 1.1] },
    { id: "topography", title: "Topography", description: "A 3D terrain drawn in glowing contour lines that rises under the cursor.", shader: "topography", p: [1.0, 0.18, 1.0] },
    { id: "waves", title: "Waves", description: "Dense flowing lines that sway like silk, bend around the cursor and spring back.", shader: "waves", p: [1.0, 0.45, 1.0] },
    { id: "web-threads", title: "Web Threads", description: "Glowing threads woven through luminous pinch points that light up under the cursor.", shader: "threads", p: [1.35, 0.45, 1.15] },
  ];

  const TIERS = {
    quality: { label: "Quality", scale: 0.75, dpr: 1.0, maxFps: 24 },
    balanced: { label: "Balanced", scale: 0.5, dpr: 1.0, maxFps: 15 },
    saver: { label: "Saver", scale: 0.4, dpr: 1.0, maxFps: 10 },
  };

  const POINTER_MODES = ["off", "subtle", "normal", "reactive"];
  const POINTER_STRENGTHS = {
    off: 0.0,
    subtle: 0.35,
    normal: 0.75,
    reactive: 1.35,
  };

  const DEFAULT_CONFIG = {
    id: "tmobile-velvet",
    tier: "balanced",
    pointerMode: "subtle",
    opacity: 1.0,
    dim: 0.08,
    dimExplicit: false,
    panelGlass: true,
    panelBlur: 10,
    pauseOnBlur: false,
    accent: "#f4f5f6",
    bgColor: "",
    ribbonColor: "",
    customMediaUrl: "",
    customMediaType: "image",
  };

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function getOption(id) {
    return OPTIONS.find((o) => o.id === id) || OPTIONS[0];
  }

  function sanitizeHex(raw, fallback) {
    if (typeof raw !== "string") return fallback;
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) return trimmed;
    return fallback;
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const validId = OPTIONS.some((o) => o.id === src.id) ? src.id : DEFAULT_CONFIG.id;
    const validTier = Object.prototype.hasOwnProperty.call(TIERS, src.tier) ? src.tier : DEFAULT_CONFIG.tier;
    const validPointerMode = POINTER_MODES.includes(src.pointerMode) ? src.pointerMode : DEFAULT_CONFIG.pointerMode;
    const opacity = Number.isFinite(Number(src.opacity)) ? clamp(Number(src.opacity), 0.1, 1.0) : DEFAULT_CONFIG.opacity;
    const dim = Number.isFinite(Number(src.dim)) ? clamp(Number(src.dim), 0.0, 0.9) : DEFAULT_CONFIG.dim;
    const panelBlur = Number.isFinite(Number(src.panelBlur)) ? clamp(Number(src.panelBlur), 0, 24) : DEFAULT_CONFIG.panelBlur;
    const accent = sanitizeHex(src.accent, DEFAULT_CONFIG.accent);
    const bgColor = sanitizeHex(src.bgColor, "");
    const ribbonColor = sanitizeHex(src.ribbonColor, "");
    const customMediaUrl = typeof src.customMediaUrl === "string" ? src.customMediaUrl.trim() : "";
    const customMediaType = src.customMediaType === "video" ? "video" : "image";
    return {
      id: validId,
      tier: validTier,
      pointerMode: validPointerMode,
      opacity,
      dim,
      dimExplicit: Boolean(src.dimExplicit),
      panelGlass: src.panelGlass !== false,
      panelBlur,
      pauseOnBlur: src.pauseOnBlur === true,
      accent,
      bgColor,
      ribbonColor,
      customMediaUrl,
      customMediaType,
    };
  }

  function readStorageMeta() {
    try {
      const raw = window.localStorage?.getItem(STORAGE_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            rev: Number.isFinite(Number(parsed.rev)) ? Math.max(0, Number(parsed.rev)) : 0,
            updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Math.max(0, Number(parsed.updatedAt)) : 0,
          };
        }
      }
    } catch {}
    return { rev: 0, updatedAt: 0 };
  }

  function writeStorageMeta(rev, updatedAt) {
    try {
      window.localStorage?.setItem(
        STORAGE_META_KEY,
        JSON.stringify({ rev: Math.max(0, Number(rev) || 0), updatedAt: Math.max(0, Number(updatedAt) || 0) })
      );
    } catch {}
  }

  function readInitialModEnabled() {
    if (window.__agyCustomThemeModEnabled === false) return false;
    try {
      const raw = window.localStorage?.getItem(MODS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.customTheme === false) {
          return false;
        }
      }
    } catch {}
    return true;
  }

  function loadConfig() {
    try {
      const raw = window.localStorage?.getItem(STORAGE_KEY);
      if (raw) return sanitizeConfig(JSON.parse(raw));
    } catch {}
    return { ...DEFAULT_CONFIG };
  }

  function extractIncomingMeta(raw, opts = {}) {
    const revCandidate = opts.rev ?? opts.revision ?? raw?._rev ?? raw?.rev ?? raw?._revision ?? 0;
    const tsCandidate = opts.updatedAt ?? raw?._updatedAt ?? raw?.updatedAt ?? 0;
    return {
      rev: Number.isFinite(Number(revCandidate)) ? Math.max(0, Number(revCandidate)) : 0,
      updatedAt: Number.isFinite(Number(tsCandidate)) ? Math.max(0, Number(tsCandidate)) : 0,
    };
  }

  let configRevision = readStorageMeta().rev;
  let lastLocalWriteAt = 0;
  let inFlightSaves = 0;
  let saveDrainActive = false;
  let pendingSavePayload = null;
  let modEnabled = readInitialModEnabled();

  function getHydrateGuardMs(opts = {}) {
    if (Number.isFinite(Number(opts.guardMs))) return Math.max(0, Number(opts.guardMs));
    if (Number.isFinite(Number(window.__agyBgHydrateGuardMs))) {
      return Math.max(0, Number(window.__agyBgHydrateGuardMs));
    }
    return DEFAULT_HYDRATE_GUARD_MS;
  }

  function writeLocalSnapshot(cfg, rev, updatedAt) {
    try {
      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {}
    writeStorageMeta(rev, updatedAt);
  }

  function drainSaveQueue() {
    if (saveDrainActive) return;
    if (typeof window.agyAccountBridge?.saveConfig !== "function") {
      pendingSavePayload = null;
      return;
    }
    saveDrainActive = true;
    inFlightSaves += 1;
    void (async () => {
      try {
        while (pendingSavePayload) {
          const nextPayload = pendingSavePayload;
          pendingSavePayload = null;
          try {
            await Promise.resolve(window.agyAccountBridge.saveConfig({ background: nextPayload }));
          } catch {}
        }
      } finally {
        saveDrainActive = false;
        inFlightSaves = Math.max(0, inFlightSaves - 1);
        // Refresh the dirty-window watermark when persistence finishes so a trailing
        // emitStateChange broadcast from this very save cannot revert a newer click.
        lastLocalWriteAt = Math.max(lastLocalWriteAt, Date.now());
      }
    })();
  }

  function saveConfig(cfg) {
    writeLocalSnapshot(cfg, configRevision, lastLocalWriteAt);
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      pendingSavePayload = { ...cfg };
      drainSaveQueue();
    }
  }

  function shouldAcceptHydration(raw, opts = {}) {
    if (opts && opts.force === true) return true;
    if (inFlightSaves > 0 || saveDrainActive || pendingSavePayload) return false;
    const guardMs = getHydrateGuardMs(opts);
    if (lastLocalWriteAt > 0 && guardMs > 0 && Date.now() - lastLocalWriteAt < guardMs) {
      return false;
    }
    const meta = extractIncomingMeta(raw, opts);
    if (meta.rev > 0 && meta.rev < configRevision) return false;
    if (meta.updatedAt > 0 && lastLocalWriteAt > 0 && meta.updatedAt < lastLocalWriteAt) {
      return false;
    }
    return true;
  }

  function hexToRgb01(hex) {
    const h = String(hex || "#a855f7").replace("#", "").trim();
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6);
    const n = parseInt(full, 16);
    if (!Number.isFinite(n)) return [0.66, 0.33, 0.97];
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
  }

  function hslToRgb01(h, s, l) {
    const hh = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (hh < 60) [r, g, b] = [c, x, 0];
    else if (hh < 120) [r, g, b] = [x, c, 0];
    else if (hh < 180) [r, g, b] = [0, c, x];
    else if (hh < 240) [r, g, b] = [0, x, c];
    else if (hh < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [clamp(r + m, 0, 1), clamp(g + m, 0, 1), clamp(b + m, 0, 1)];
  }

  function computePalette(accentHex, isLight, bgColorHex = "", ribbonColorHex = "") {
    const hasCustomBg = Boolean(bgColorHex);
    const hasCustomRibbon = Boolean(ribbonColorHex);
    const bg = hasCustomBg
      ? hexToRgb01(bgColorHex)
      : isLight
        ? [0.961, 0.961, 0.957]
        : [0.031, 0.031, 0.039];

    const accentRgb = hexToRgb01(accentHex);

    if (hasCustomRibbon) {
      const [rr, rg, rb] = hexToRgb01(ribbonColorHex);
      const [rh, rs, rl] = rgbToHsl(rr, rg, rb);
      if (rs < 0.12) {
        // Explicit neutral ribbon (e.g. crisp #ffffff white on a pink background).
        const warm = [
          clamp(rr * 0.96 + (rl > 0.5 ? 0.03 : 0.08), 0, 1),
          clamp(rg * 0.96 + (rl > 0.5 ? 0.03 : 0.08), 0, 1),
          clamp(rb * 0.98 + (rl > 0.5 ? 0.02 : 0.10), 0, 1),
        ];
        const cool = [
          clamp(rr * 0.88 + (rl > 0.5 ? 0.04 : 0.14), 0, 1),
          clamp(rg * 0.88 + (rl > 0.5 ? 0.04 : 0.14), 0, 1),
          clamp(rb * 0.92 + (rl > 0.5 ? 0.04 : 0.16), 0, 1),
        ];
        return { main: [rr, rg, rb], warm, cool, bg, ribbon: [rr, rg, rb], accent: accentRgb };
      }
      return {
        main: [rr, rg, rb],
        warm: hslToRgb01(rh + 24, clamp(rs, 0.25, 0.95), clamp(rl + 0.04, 0.2, 0.92)),
        cool: hslToRgb01(rh - 24, clamp(rs * 0.9, 0.2, 0.9), clamp(rl - 0.06, 0.15, 0.85)),
        bg,
        ribbon: [rr, rg, rb],
        accent: accentRgb,
      };
    }

    const [r, g, b] = accentRgb;
    const [h, s] = rgbToHsl(r, g, b);
    const grey = s < 0.12;
    if (grey) {
      const bgLum = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
      const useDarkForeground = hasCustomBg ? bgLum > 0.72 : isLight;
      if (useDarkForeground) {
        const main = [0.247, 0.247, 0.275];
        return {
          main,
          warm: [0.322, 0.322, 0.357],
          cool: [0.443, 0.443, 0.478],
          bg,
          ribbon: main,
          accent: accentRgb,
        };
      }
      const main = [0.957, 0.961, 0.965];
      return {
        main,
        warm: [0.831, 0.831, 0.847],
        cool: [0.545, 0.553, 0.580],
        bg,
        ribbon: main,
        accent: accentRgb,
      };
    }
    const L = isLight && !hasCustomBg ? 0.42 : 0.62;
    const S = clamp(s * 0.85, 0.35, 0.78);
    const main = hslToRgb01(h, S, L);
    return {
      main,
      warm: hslToRgb01(h + 32, S, L),
      cool: hslToRgb01(h - 32, S * 0.9, L - 0.06),
      bg,
      ribbon: main,
      accent: accentRgb,
    };
  }

  const VERT_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const FRAG_HEADER = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    varying vec2 v_uv;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;
    uniform float u_pointer_strength;
    uniform vec3 u_c1;
    uniform vec3 u_c2;
    uniform vec3 u_c3;
    uniform vec3 u_bg;
    uniform vec3 u_ribbon;
    uniform vec3 u_param;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = m * p * 2.02;
        a *= 0.5;
      }
      return v;
    }
  `;

  const SHADERS = {
    aurora: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        vec2 m = (u_mouse - 0.5) * (0.45 * u_pointer_strength);
        float t = u_time * u_param.y;
        float sc = u_param.x;
        float n1 = fbm(vec2(uv.x * 2.4 * sc + t + m.x, uv.y * 1.4 - t * 0.6));
        float n2 = fbm(vec2(uv.x * 3.8 * sc - t * 0.7, uv.y * 2.0 + n1 * 1.5 + m.y));
        float band = smoothstep(0.15, 0.85, 1.0 - abs(uv.y - (0.58 + (n2 - 0.5) * 0.45 + m.y * 0.25)));
        float glow = exp(-length(uv - u_mouse) * 3.6) * 0.22 * u_pointer_strength;
        vec3 col = mix(u_bg, u_c3, clamp(band * n1 * 0.85 + glow * 0.5, 0.0, 1.0));
        col = mix(col, u_ribbon, smoothstep(0.35, 0.9, band * n2 + glow * 0.4));
        col = mix(col, u_c2, smoothstep(0.6, 1.0, band * n1 * n2 * 1.6 + glow * 0.35));
        gl_FragColor = vec4(col, 1.0);
      }`,
    balatro: `${FRAG_HEADER}
      void main() {
        vec2 p = (v_uv - 0.5) * vec2(u_res.x / max(u_res.y, 1.0), 1.0) * (2.4 * u_param.x);
        vec2 m = (u_mouse - 0.5) * (0.75 * u_pointer_strength);
        p += m * (0.45 * u_pointer_strength) / (length(p - m) + 0.55);
        float len = length(p);
        float ang = atan(p.y, p.x) + u_time * u_param.y - 1.4 * len;
        vec2 q = vec2(cos(ang), sin(ang)) * len;
        float tStep = u_time * (u_param.y * 1.7);
        for (int i = 0; i < 4; i++) {
          q += sin(q.yx * 1.6 + tStep + float(i)) * 0.35;
        }
        float v = 0.5 + 0.5 * sin(q.x * 3.0 + q.y * 2.4);
        vec3 col = mix(u_bg, u_c3, smoothstep(0.0, 0.55, v));
        col = mix(col, u_ribbon, smoothstep(0.35, 0.85, v));
        col = mix(col, u_c2, smoothstep(0.72, 1.0, v));
        gl_FragColor = vec4(col, 1.0);
      }`,
    "dark-veil": `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * u_pointer_strength;
        float w = fbm(uv * (2.6 * u_param.x) + vec2(t, -t * 0.5) + m * 0.25);
        float d = length(uv - u_mouse);
        float veil = exp(-abs(uv.y - 0.5 - (w - 0.5) * 0.55 - m.y * 0.16) * 5.0);
        veil += 0.32 * u_pointer_strength * exp(-d * 3.5);
        vec3 col = mix(u_bg, u_ribbon, clamp(veil * 0.85, 0.0, 1.0));
        col = mix(col, u_c2, clamp(pow(clamp(veil, 0.0, 1.0), 3.0) * 0.45, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
    silk: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv * (2.2 * u_param.x);
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * u_pointer_strength;
        float f = sin(uv.x * 3.0 + t + m.y * 1.4 + sin(uv.y * 2.5 - t * 0.7)) * 0.5 + 0.5;
        float f2 = sin(uv.y * 4.0 - t * 0.8 + f * 2.4 + m.x * 2.4) * 0.5 + 0.5;
        float sheen = pow(f * f2, 2.2);
        vec3 col = mix(u_bg, u_c3, f * 0.55);
        col = mix(col, u_ribbon, f2 * 0.65);
        col = mix(col, u_c2, clamp(sheen * 0.55 * u_param.z, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
    "tmobile-velvet": `${FRAG_HEADER}
      float sq(float x) { return x * x; }
      void main() {
        // Flip y to top-down so sweeping ribbons match the T-Mobile Visa Signature card layout.
        vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
        float t = u_time * (0.45 + 0.85 * u_param.y);
        vec2 m = (u_mouse - 0.5) * u_pointer_strength;

        // Fine brushed obsidian anodized-metal base.
        float grain = sin(uv.y * 540.0 + sin(uv.x * 16.0 + t * 0.2) * 1.3) * 0.5 + 0.5;
        float grain2 = sin(uv.y * 1120.0 - uv.x * 9.0) * 0.5 + 0.5;
        float metal = (grain * 0.65 + grain2 * 0.35 - 0.5) * 0.014;
        vec3 base = max(u_bg, vec3(0.014, 0.0, 0.022)) + vec3(metal * 0.85, metal * 0.3, metal * 0.65);

        // Subtle breathing deep plum aura in upper corners.
        vec2 trCenter = vec2(0.96, 0.04) + m * vec2(-0.08, 0.06);
        vec2 tlCenter = vec2(0.06, 0.08) + m * vec2(0.06, 0.05);
        float trGlow = exp(-dot((uv - trCenter) * vec2(1.05, 1.45), (uv - trCenter) * vec2(1.05, 1.45)) * 2.6);
        float tlGlow = exp(-dot((uv - tlCenter) * vec2(1.15, 1.5), (uv - tlCenter) * vec2(1.15, 1.5)) * 3.4);
        float breathe = 0.88 + 0.12 * sin(t * 0.75);
        vec3 plumDeep = mix(vec3(0.086, 0.0, 0.063), u_ribbon * 0.22, 0.28);
        vec3 plumMid = mix(vec3(0.176, 0.0, 0.098), u_ribbon * 0.36, 0.36);
        vec3 col = base + plumDeep * (trGlow * 0.58 + tlGlow * 0.42) * breathe;

        // Concentric sweeping arc coordinate from left-mid edge down to bottom-center.
        vec2 arcOrigin = vec2(0.95, 0.06) + m * vec2(-0.06, 0.05);
        vec2 d = (uv - arcOrigin) * vec2(0.86, 1.12);
        float r = length(d);
        float ang = atan(d.y, d.x);
        float wave = 0.016 * sin(ang * 3.2 - t * 1.15) + 0.008 * cos(ang * 5.0 + t * 0.72);
        float rw = r + wave;

        // Primary broad sweeping velvet ribbon.
        float pDist = rw - 0.88;
        float pTrough = exp(-sq((pDist - 0.085) / 0.095)) * 0.82 + exp(-sq((pDist + 0.115) / 0.095)) * 0.85;
        float pFlank = exp(-sq(pDist / 0.105));
        float pCore = exp(-sq((pDist - 0.005) / 0.046));
        float pGlint = pow(max(0.0, 0.5 + 0.5 * sin(ang * 2.4 - t * 1.35 + m.x * 2.4)), 3.0);

        // Secondary sleek parallel ribbon tucked toward bottom-left.
        float sDist = rw - 1.07;
        float sFlank = exp(-sq(sDist / 0.052));
        float sCore = exp(-sq(sDist / 0.022));
        float sGlint = pow(max(0.0, 0.5 + 0.5 * sin(ang * 3.0 + t * 1.05 - m.y * 2.0)), 3.0);

        // Upper-right counter-sweep velvet fold.
        float uDist = rw - 0.43;
        float uFold = exp(-sq(uDist / 0.16)) * smoothstep(-0.3, 0.8, uv.x - uv.y * 0.45);
        float uCrest = exp(-sq((uDist - 0.015) / 0.06)) * smoothstep(0.1, 0.9, uv.x);

        // Deep obsidian shadow troughs, velvet plum flanks, restrained wine-magenta crests.
        col = mix(col, vec3(0.0, 0.0, 0.006), clamp(pTrough, 0.0, 0.92));
        vec3 magentaBody = mix(vec3(0.43, 0.0, 0.22), u_ribbon * 0.48, 0.45);
        vec3 magentaBright = mix(vec3(0.62, 0.0, 0.32), mix(u_ribbon, u_c2, 0.25) * 0.65, 0.42);

        col += plumMid * (uFold * 0.26 * breathe) + magentaBody * (uCrest * 0.12 * (0.75 + 0.25 * sin(t * 0.9 + ang * 2.0)));
        col += plumMid * (pFlank * 0.40) + magentaBody * (pCore * (0.48 + 0.22 * pGlint));
        col += magentaBright * (pow(max(0.0, pCore), 2.0) * (0.14 + 0.20 * pGlint));
        col += plumMid * (sFlank * 0.26) + magentaBody * (sCore * (0.32 + 0.18 * sGlint));

        // Whisper-soft travelling platinum card-tilt sheen.
        float sweepPos = 0.5 + 0.58 * sin(t * 0.55) + m.x * 0.35;
        float diag = uv.x * 0.72 + uv.y * 0.45;
        float sheenBand = exp(-sq((diag - sweepPos) / 0.16));
        vec3 platinum = vec3(0.90, 0.84, 0.89);
        float sheenMask = 0.04 + 0.48 * (pCore + sCore * 0.6 + uCrest * 0.45);
        col += platinum * (sheenBand * sheenMask * 0.14);

        // Stealth vignette keeps center obsidian and text effortless to read.
        float vig = 1.0 - smoothstep(0.22, 1.05, length((uv - vec2(0.5, 0.45)) * vec2(1.05, 1.15)));
        col *= 0.82 + 0.16 * vig;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
    plasma: `${FRAG_HEADER}
      void main() {
        vec2 p = (v_uv - 0.5) * (3.5 * u_param.x);
        float t = u_time * u_param.y;
        vec2 pm = (u_mouse - 0.5) * (2.4 * u_pointer_strength);
        float v = sin(p.x + t) + sin(p.y - t * 0.8) + sin((p.x + p.y) * 0.9 + t * 0.6);
        v += sin(length(p - pm) * 2.5 - t * 1.1) * (0.65 + 0.35 * u_pointer_strength);
        v = v * 0.25 + 0.5;
        vec3 col = mix(u_c3, u_ribbon, smoothstep(0.15, 0.65, v));
        col = mix(col, u_c2, smoothstep(0.6, 0.98, v));
        col = mix(u_bg, col, 0.85);
        gl_FragColor = vec4(col, 1.0);
      }`,
    iridescence: `${FRAG_HEADER}
      void main() {
        vec2 uv = (v_uv - 0.5) * (2.6 * u_param.x) + (u_mouse - 0.5) * (0.65 * u_pointer_strength);
        float t = u_time * u_param.y * 0.4;
        float a = 0.0;
        float d = 0.0;
        for (int i = 0; i < 4; i++) {
          float fi = float(i);
          a += cos(fi - d - a * uv.x);
          d += sin(uv.y * (fi + 1.0) + a + t);
        }
        vec3 rainbow = 0.5 + 0.5 * cos(vec3(d, a, d + a) + vec3(0.0, 2.0, 4.0));
        vec3 col = mix(u_bg, mix(rainbow, u_ribbon, 0.4), 0.72);
        gl_FragColor = vec4(col, 1.0);
      }`,
    "liquid-chrome": `${FRAG_HEADER}
      void main() {
        vec2 p = (v_uv - 0.5) * (2.8 * u_param.x);
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * (2.6 * u_pointer_strength);
        for (int i = 1; i <= 4; i++) {
          float fi = float(i);
          float inv = 0.28 / fi;
          p.x += inv * sin(fi * p.y + t + m.x);
          p.y += inv * cos(fi * p.x - t + m.y);
        }
        float chrome = 0.5 + 0.5 * sin((p.x + p.y) * 2.5);
        float c2 = chrome * chrome;
        float spec = c2 * c2;
        vec3 col = mix(u_bg, u_c3 * 0.9, chrome * 0.65);
        col = mix(col, mix(u_ribbon, vec3(1.0), 0.35), clamp(spec * 0.75, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
    dither: `${FRAG_HEADER}
      float bayer4(vec2 p) {
        vec2 c = floor(mod(p, 4.0));
        vec2 hi = floor(c * 0.5);
        vec2 lo = c - hi * 2.0;
        float b0 = abs(lo.x - lo.y);
        float b1 = lo.y;
        float b2 = abs(hi.x - hi.y);
        float b3 = hi.y;
        return (b0 * 8.0 + b1 * 4.0 + b2 * 2.0 + b3) * (1.0 / 16.0);
      }
      void main() {
        vec2 uv = v_uv;
        float w = fbm(uv * (3.0 * u_param.x) + vec2(u_time * u_param.y, -u_time * (u_param.y * 0.6)));
        w += 0.28 * u_pointer_strength * exp(-length(uv - u_mouse) * 4.0);
        float thr = bayer4(gl_FragCoord.xy * 0.5);
        float q = step(thr, clamp(w, 0.0, 1.0));
        vec3 col = mix(u_bg, mix(u_c3, u_ribbon, uv.x), q * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }`,
    "color-bends": `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * u_pointer_strength;
        float bend = sin(uv.x * (4.5 * u_param.x) + t + m.x * 1.1) * 0.22 + cos(uv.y * 3.2 - t * 0.7) * 0.18;
        float d = uv.y + bend + m.y * 0.28;
        vec3 col = mix(u_c3, u_ribbon, smoothstep(0.1, 0.55, d));
        col = mix(col, u_c2, smoothstep(0.5, 0.92, d));
        col = mix(u_bg, col, 0.75);
        gl_FragColor = vec4(col, 1.0);
      }`,
    grainient: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        float t = u_time * u_param.y;
        float n = fbm(uv * (2.2 * u_param.x) + vec2(t, t * 0.6) + (u_mouse - 0.5) * (0.55 * u_pointer_strength));
        vec3 col = mix(u_c3, u_ribbon, smoothstep(0.2, 0.65, n));
        col = mix(col, u_c2, smoothstep(0.55, 0.95, n));
        float grain = (hash21(gl_FragCoord.xy + fract(u_time)) - 0.5) * 0.08;
        col = mix(u_bg, col, 0.78) + grain;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
    galaxy: `${FRAG_HEADER}
      void main() {
        vec2 uv = (v_uv - 0.5) * vec2(u_res.x / max(u_res.y, 1.0), 1.0);
        vec2 par = (u_mouse - 0.5) * (0.24 * u_pointer_strength);
        vec3 col = u_bg;
        float neb = fbm((uv + par * 0.45) * 2.2 + u_time * 0.03);
        col = mix(col, mix(u_c3, u_ribbon, neb), clamp(neb * 0.32, 0.0, 1.0));
        for (int layer = 0; layer < 3; layer++) {
          float fl = float(layer + 1);
          vec2 g = (uv + par * fl * 0.35 + vec2(0.0, u_time * (0.04 * u_param.y) * fl)) * (14.0 * fl * u_param.x);
          vec2 id = floor(g);
          vec2 f = fract(g) - 0.5;
          float rnd = hash21(id + fl * 31.7);
          if (rnd > 0.86) {
            float tw = 0.6 + 0.4 * sin(u_time * (2.0 + rnd * 4.0) + rnd * 20.0);
            float star = (1.0 - smoothstep(0.0, 0.18, length(f))) * tw;
            col = mix(col, mix(u_ribbon, vec3(1.0), 0.5), clamp(star * (0.9 / fl), 0.0, 1.0));
          }
        }
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
    beams: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        vec2 m = (u_mouse - 0.5) * u_pointer_strength;
        vec2 src = vec2(0.3 + m.x * 0.45, 1.1 + m.y * 0.15);
        vec2 d = uv - src;
        float ang = atan(d.y, d.x);
        float rays = 0.5 + 0.5 * sin(ang * (14.0 * u_param.x) + u_time * u_param.y + fbm(vec2(ang * 3.0, u_time * 0.2)) * 2.0);
        float fade = exp(-length(d) * 1.15);
        vec3 col = mix(u_bg, u_ribbon, rays * fade * 0.85);
        col = mix(col, u_c2, clamp(rays * rays * rays * fade * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
    "crt-warp": `${FRAG_HEADER}
      void main() {
        vec2 p = v_uv * 2.0 - 1.0;
        p *= 1.0 + 0.08 * dot(p, p);
        vec2 uv = p * 0.5 + 0.5;
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * (0.24 * u_pointer_strength);
        float pl = fbm((uv + m) * (4.0 * u_param.x) + vec2(t * 0.4, -t * 0.3));
        pl += 0.18 * u_pointer_strength * exp(-length(uv - u_mouse) * 4.2);
        float scan = 0.85 + 0.15 * sin(uv.y * u_res.y * 1.1);
        vec3 col = mix(u_bg, mix(u_c3, u_ribbon, clamp(pl, 0.0, 1.0)), 0.8) * scan;
        float vig = 1.0 - smoothstep(0.45, 1.35, length(p));
        gl_FragColor = vec4(col * vig, 1.0);
      }`,
    topography: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv * (2.4 * u_param.x);
        float h = fbm(uv + vec2(u_time * (u_param.y * 0.35), -u_time * (u_param.y * 0.22)));
        h += 0.32 * u_pointer_strength * exp(-length(v_uv - u_mouse) * 4.0);
        float lines = abs(fract(h * 14.0) - 0.5);
        float contour = 1.0 - smoothstep(0.015, 0.08, lines);
        vec3 col = mix(u_bg, mix(u_c3, u_ribbon, clamp(h, 0.0, 1.0)), contour * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }`,
    "pixel-snow": `${FRAG_HEADER}
      void main() {
        float invResY = 1.0 / max(u_res.y, 1.0);
        float aspect = u_res.x * invResY;
        vec2 uv = v_uv;
        vec3 col = u_bg;
        float t = u_time * max(0.25, u_param.y);
        float pushX = 0.0;
        if (u_pointer_strength > 0.01) {
          vec2 dm = (uv - u_mouse) * vec2(aspect, 1.0);
          float d2 = dot(dm, dm);
          if (d2 < 0.035) {
            pushX = dm.x * exp(-d2 * 45.0) * 0.045 * u_pointer_strength;
          }
        }
        for (int layer = 0; layer < 4; layer++) {
          float fl = float(layer + 1);
          float depth = 0.35 + fl * 0.18;
          float cellCount = (18.0 + fl * 12.0) * u_param.x;
          vec2 p = uv;
          p.x -= pushX * depth;
          p.y += t * (0.045 + depth * 0.09);
          p.x += sin(t * (0.7 + fl * 0.25) + p.y * 5.0 + fl * 2.1) * 0.012;
          vec2 grid = p * vec2(cellCount * aspect, cellCount);
          vec2 id = floor(grid);
          vec2 f = fract(grid);
          float rnd = hash21(id + fl * 53.17);
          if (rnd > 0.89) {
            vec2 center = vec2(0.25 + 0.5 * hash21(id + 11.3), 0.25 + 0.5 * hash21(id + 29.7));
            vec2 q = abs(f - center);
            float sz = 0.09 + 0.09 * depth;
            float aa = max(0.015, 0.65 * cellCount * invResY);
            float flake = 1.0 - smoothstep(sz - aa, sz + aa, max(q.x, q.y));
            if (flake > 0.001) {
              float alpha = flake * (0.45 + 0.48 * depth);
              vec3 tint = mix(u_c2, u_ribbon, depth);
              col = mix(col, tint, alpha);
            }
          }
        }
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
    threads: `${FRAG_HEADER}
      float Perlin2D(vec2 P) {
        vec2 Pi = floor(P);
        vec4 Pf_Pfmin1 = P.xyxy - vec4(Pi, Pi + 1.0);
        vec4 Pt = vec4(Pi.xy, Pi.xy + 1.0);
        Pt = Pt - floor(Pt * (1.0 / 71.0)) * 71.0;
        Pt += vec2(26.0, 161.0).xyxy;
        Pt *= Pt;
        Pt = Pt.xzxz * Pt.yyww;
        vec4 hash_x = fract(Pt * (1.0 / 951.135664));
        vec4 hash_y = fract(Pt * (1.0 / 642.949883));
        vec4 grad_x = hash_x - 0.49999;
        vec4 grad_y = hash_y - 0.49999;
        vec4 grad_results = inversesqrt(grad_x * grad_x + grad_y * grad_y) * (grad_x * Pf_Pfmin1.xzxz + grad_y * Pf_Pfmin1.yyww);
        grad_results *= 1.4142135623730950;
        vec2 blend = Pf_Pfmin1.xy * Pf_Pfmin1.xy * Pf_Pfmin1.xy * (Pf_Pfmin1.xy * (Pf_Pfmin1.xy * 6.0 - 15.0) + 10.0);
        vec4 blend2 = vec4(blend, vec2(1.0 - blend));
        return dot(grad_results, blend2.zxzx * blend2.wwyy);
      }
      void main() {
        float aspect = u_res.x / max(u_res.y, 1.0);
        float invAspect = 1.0 / max(aspect, 1.0);
        vec2 centered = (v_uv - 0.5) * vec2(aspect, 1.0);
        const float cA = 0.90630779;
        const float sA = 0.42261826;
        vec2 rot = vec2(centered.x * cA + centered.y * sA, -centered.x * sA + centered.y * cA);
        vec2 uv = vec2(rot.x * invAspect + 0.5, rot.y + 0.5);

        vec2 mCent = (u_mouse - 0.5) * vec2(aspect, 1.0);
        vec2 mRot = vec2(mCent.x * cA + mCent.y * sA, -mCent.x * sA + mCent.y * cA);
        vec2 mUv = vec2(mRot.x * invAspect + 0.5, mRot.y + 0.5);

        float waves = max(0.5, u_param.x);
        float speed = u_param.y;
        float timeScaled = u_time * speed * 0.1 + (u_mouse.x - 0.5) * (0.45 * u_pointer_strength);
        float mouseAmp = 1.0 + (u_mouse.y - 0.5) * (0.25 * u_pointer_strength);

        // Hoist loop-invariant secondary Perlin noise and pointer bounds outside the 32-line loop.
        float uvxWaves = uv.x * waves;
        float t25 = timeScaled * 2.5;
        float mixW = clamp(uv.x, 0.0, 1.0) * 0.3;
        float n2 = Perlin2D(vec2(timeScaled * 3.5, (uvxWaves + timeScaled) * 3.5)) * 0.6666667;
        float dxM = uv.x - mUv.x;
        float dxM2 = dxM * dxM;
        bool nearMouse = (u_pointer_strength > 0.01) && (dxM2 < 0.14);
        float mousePad = nearMouse ? (0.18 * u_pointer_strength) : 0.0;

        vec3 accum = vec3(0.0);
        float alphaSum = 0.0;
        const float INV_COUNT = 1.0 / 32.0;

        for (int i = 0; i < 32; i++) {
          float perc = float(i) * INV_COUNT;
          float splitPoint = 0.04 + perc * 0.5;
          float ampNorm = smoothstep(splitPoint, max(0.7, splitPoint + 0.2), uv.x);
          float finalAmp = ampNorm * 0.42 * mouseAmp;
          float yBase = 0.5 + (perc - 0.5) * 0.38;

          // Skip Perlin evaluation when this thread's vertical envelope cannot reach uv.y.
          float maxReach = finalAmp * 0.72 + mousePad + 0.02;
          if (abs(uv.y - yBase) > maxReach) continue;

          float n1 = Perlin2D(vec2(t25, (uvxWaves + perc) * 2.5));
          float xnoise = mix(n1, n2, mixW);
          float y = yBase + xnoise * 0.5 * finalAmp;
          if (nearMouse) {
            float dyM = y - mUv.y;
            float d2 = dxM2 + dyM * dyM;
            if (d2 < 0.14) {
              float pull = exp(-d2 * 40.0);
              y += dyM * pull * 0.16 * u_pointer_strength;
            }
          }
          float blur = smoothstep(splitPoint, splitPoint + 0.05, uv.x) * perc;
          float thickness = mix(0.0042, 0.0012, perc) + 0.0085 * blur;
          float d = abs(uv.y - y);
          if (d >= thickness) continue;

          float lineCov = 1.0 - smoothstep(0.0, thickness, d);
          float taper = 1.0 - smoothstep(0.0, 1.0, pow(max(perc, 0.0001), 0.3)) * 0.82;
          float cov = lineCov * taper * 0.58 * u_param.z;
          vec3 lineCol = mix(u_ribbon, u_c2, perc * 0.35);
          float w = cov * (1.0 - alphaSum);
          accum += lineCol * w;
          alphaSum = min(1.0, alphaSum + w);
          if (alphaSum > 0.995) break;
        }

        // Subtle Abstract homepage starfield dust specks.
        vec2 starGrid = v_uv * vec2(aspect * 38.0, 38.0);
        vec2 sid = floor(starGrid);
        vec2 sf = fract(starGrid) - 0.5;
        float sr = hash21(sid + 17.3);
        float dust = 0.0;
        if (sr > 0.945) {
          float tw = 0.45 + 0.55 * sin(u_time * (0.9 + sr * 2.0) + sr * 40.0);
          dust = (1.0 - smoothstep(0.0, 0.14, length(sf))) * tw * 0.28;
        }

        // Alpha-over compositing preserves vivid contrast for any bgColor + ribbonColor pair.
        vec3 col = u_bg * (1.0 - alphaSum) + accum;
        col = mix(col, mix(u_ribbon, u_c2, 0.35), clamp(dust, 0.0, 1.0));
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
    waves: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        vec3 col = u_bg;
        for (int i = 0; i < 6; i++) {
          float fi = float(i);
          float y = 0.16 + fi * 0.135;
          y += 0.055 * sin(uv.x * (5.0 * u_param.x) + u_time * (u_param.y + fi * 0.08) + fi * 1.1);
          y += (0.045 * u_pointer_strength) * exp(-abs(uv.x - u_mouse.x) * 4.0) * (u_mouse.y - 0.5);
          float line = 1.0 - smoothstep(0.002, 0.014, abs(uv.y - y));
          col = mix(col, mix(u_c3, u_ribbon, fi / 5.0), clamp(line * 0.8, 0.0, 1.0));
        }
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
  };

  // Native WebGPU WGSL shaders for zero-overhead GPU execution inside the OffscreenCanvas worker.
  const WGSL_HEADER = `
    struct Uniforms {
      res: vec2<f32>,
      time: f32,
      pointerStrength: f32,
      mouse: vec2<f32>,
      _pad0: vec2<f32>,
      c1: vec4<f32>,
      c2: vec4<f32>,
      c3: vec4<f32>,
      bg: vec4<f32>,
      ribbon: vec4<f32>,
      param: vec4<f32>,
    };
    @group(0) @binding(0) var<uniform> u: Uniforms;

    struct VsOut {
      @builtin(position) pos: vec4<f32>,
      @location(0) uv: vec2<f32>,
    };

    @vertex
    fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
      var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0)
      );
      let p = positions[vid];
      var out: VsOut;
      out.pos = vec4<f32>(p, 0.0, 1.0);
      out.uv = p * 0.5 + vec2<f32>(0.5, 0.5);
      return out;
    }

    fn hash21(p_in: vec2<f32>) -> f32 {
      var p = fract(p_in * vec2<f32>(123.34, 456.21));
      p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32, 45.32)));
      return fract(p.x * p.y);
    }

    fn noise2(p: vec2<f32>) -> f32 {
      let i = floor(p);
      var f = fract(p);
      f = f * f * (vec2<f32>(3.0) - 2.0 * f);
      let a = hash21(i);
      let b = hash21(i + vec2<f32>(1.0, 0.0));
      let c = hash21(i + vec2<f32>(0.0, 1.0));
      let d = hash21(i + vec2<f32>(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    fn fbm(p_in: vec2<f32>) -> f32 {
      var p = p_in;
      var v = 0.0;
      var a = 0.5;
      let m = mat2x2<f32>(0.8, -0.6, 0.6, 0.8);
      for (var i = 0; i < 4; i = i + 1) {
        v = v + a * noise2(p);
        p = (m * p) * 2.02;
        a = a * 0.5;
      }
      return v;
    }
  `;

  const WGSL_SHADERS = {
    threads: `${WGSL_HEADER}
      fn perlin2d(P: vec2<f32>) -> f32 {
        let Pi = floor(P);
        let Pf_Pfmin1 = vec4<f32>(P - Pi, P - (Pi + vec2<f32>(1.0)));
        var Pt = vec4<f32>(Pi, Pi + vec2<f32>(1.0));
        Pt = Pt - floor(Pt * (1.0 / 71.0)) * 71.0;
        Pt = Pt + vec4<f32>(26.0, 161.0, 26.0, 161.0);
        Pt = Pt * Pt;
        Pt = Pt.xzxz * Pt.yyww;
        let hash_x = fract(Pt * (1.0 / 951.135664));
        let hash_y = fract(Pt * (1.0 / 642.949883));
        let grad_x = hash_x - vec4<f32>(0.49999);
        let grad_y = hash_y - vec4<f32>(0.49999);
        var grad_results = inverseSqrt(grad_x * grad_x + grad_y * grad_y) * (grad_x * Pf_Pfmin1.xzxz + grad_y * Pf_Pfmin1.yyww);
        grad_results = grad_results * 1.4142135623730950;
        let pxy = Pf_Pfmin1.xy;
        let blend = pxy * pxy * pxy * (pxy * (pxy * 6.0 - vec2<f32>(15.0)) + vec2<f32>(10.0));
        let blend2 = vec4<f32>(blend, vec2<f32>(1.0) - blend);
        return dot(grad_results, blend2.zxzx * blend2.wwyy);
      }

      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let aspect = u.res.x / max(u.res.y, 1.0);
        let invAspect = 1.0 / max(aspect, 1.0);
        let centered = (in.uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0);
        let cA = 0.90630779;
        let sA = 0.42261826;
        let rot = vec2<f32>(centered.x * cA + centered.y * sA, -centered.x * sA + centered.y * cA);
        let uv = vec2<f32>(rot.x * invAspect + 0.5, rot.y + 0.5);

        let mCent = (u.mouse - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0);
        let mRot = vec2<f32>(mCent.x * cA + mCent.y * sA, -mCent.x * sA + mCent.y * cA);
        let mUv = vec2<f32>(mRot.x * invAspect + 0.5, mRot.y + 0.5);

        let waves = max(0.5, u.param.x);
        let speed = u.param.y;
        let timeScaled = u.time * speed * 0.1 + (u.mouse.x - 0.5) * (0.45 * u.pointerStrength);
        let mouseAmp = 1.0 + (u.mouse.y - 0.5) * (0.25 * u.pointerStrength);

        let uvxWaves = uv.x * waves;
        let t25 = timeScaled * 2.5;
        let mixW = clamp(uv.x, 0.0, 1.0) * 0.3;
        let n2 = perlin2d(vec2<f32>(timeScaled * 3.5, (uvxWaves + timeScaled) * 3.5)) * 0.6666667;
        let dxM = uv.x - mUv.x;
        let dxM2 = dxM * dxM;
        let nearMouse = (u.pointerStrength > 0.01) && (dxM2 < 0.14);
        let mousePad = select(0.0, 0.18 * u.pointerStrength, nearMouse);

        var accum = vec3<f32>(0.0);
        var alphaSum = 0.0;
        let invCount = 1.0 / 32.0;

        for (var i = 0; i < 32; i = i + 1) {
          let perc = f32(i) * invCount;
          let splitPoint = 0.04 + perc * 0.5;
          let ampNorm = smoothstep(splitPoint, max(0.7, splitPoint + 0.2), uv.x);
          let finalAmp = ampNorm * 0.42 * mouseAmp;
          let yBase = 0.5 + (perc - 0.5) * 0.38;
          let maxReach = finalAmp * 0.72 + mousePad + 0.02;
          if (abs(uv.y - yBase) > maxReach) { continue; }

          let n1 = perlin2d(vec2<f32>(t25, (uvxWaves + perc) * 2.5));
          let xnoise = mix(n1, n2, mixW);
          var y = yBase + xnoise * 0.5 * finalAmp;
          if (nearMouse) {
            let dyM = y - mUv.y;
            let d2 = dxM2 + dyM * dyM;
            if (d2 < 0.14) {
              let pull = exp(-d2 * 40.0);
              y = y + dyM * pull * 0.16 * u.pointerStrength;
            }
          }
          let blur = smoothstep(splitPoint, splitPoint + 0.05, uv.x) * perc;
          let thickness = mix(0.0042, 0.0012, perc) + 0.0085 * blur;
          let d = abs(uv.y - y);
          if (d >= thickness) { continue; }

          let lineCov = 1.0 - smoothstep(0.0, thickness, d);
          let taper = 1.0 - smoothstep(0.0, 1.0, pow(max(perc, 0.0001), 0.3)) * 0.82;
          let cov = lineCov * taper * 0.58 * u.param.z;
          let lineCol = mix(u.ribbon.rgb, u.c2.rgb, perc * 0.35);
          let w = cov * (1.0 - alphaSum);
          accum = accum + lineCol * w;
          alphaSum = min(1.0, alphaSum + w);
          if (alphaSum > 0.995) { break; }
        }

        let starGrid = in.uv * vec2<f32>(aspect * 38.0, 38.0);
        let sid = floor(starGrid);
        let sf = fract(starGrid) - vec2<f32>(0.5);
        let sr = hash21(sid + vec2<f32>(17.3));
        var dust = 0.0;
        if (sr > 0.945) {
          let tw = 0.45 + 0.55 * sin(u.time * (0.9 + sr * 2.0) + sr * 40.0);
          dust = (1.0 - smoothstep(0.0, 0.14, length(sf))) * tw * 0.28;
        }

        var col = u.bg.rgb * (1.0 - alphaSum) + accum;
        col = mix(col, mix(u.ribbon.rgb, u.c2.rgb, 0.35), clamp(dust, 0.0, 1.0));
        return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      }`,
    "pixel-snow": `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let invResY = 1.0 / max(u.res.y, 1.0);
        let aspect = u.res.x * invResY;
        let uv = in.uv;
        var col = u.bg.rgb;
        let t = u.time * max(0.25, u.param.y);
        var pushX = 0.0;
        if (u.pointerStrength > 0.01) {
          let dm = (uv - u.mouse) * vec2<f32>(aspect, 1.0);
          let d2 = dot(dm, dm);
          if (d2 < 0.035) {
            pushX = dm.x * exp(-d2 * 45.0) * 0.045 * u.pointerStrength;
          }
        }
        for (var layer = 0; layer < 4; layer = layer + 1) {
          let fl = f32(layer + 1);
          let depth = 0.35 + fl * 0.18;
          let cellCount = (18.0 + fl * 12.0) * u.param.x;
          var p = uv;
          p.x = p.x - pushX * depth;
          p.y = p.y + t * (0.045 + depth * 0.09);
          p.x = p.x + sin(t * (0.7 + fl * 0.25) + p.y * 5.0 + fl * 2.1) * 0.012;
          let grid = p * vec2<f32>(cellCount * aspect, cellCount);
          let id = floor(grid);
          let f = fract(grid);
          let rnd = hash21(id + vec2<f32>(fl * 53.17));
          if (rnd > 0.89) {
            let center = vec2<f32>(0.25 + 0.5 * hash21(id + vec2<f32>(11.3)), 0.25 + 0.5 * hash21(id + vec2<f32>(29.7)));
            let q = abs(f - center);
            let sz = 0.09 + 0.09 * depth;
            let aa = max(0.015, 0.65 * cellCount * invResY);
            let flake = 1.0 - smoothstep(sz - aa, sz + aa, max(q.x, q.y));
            if (flake > 0.001) {
              let alpha = flake * (0.45 + 0.48 * depth);
              let tint = mix(u.c2.rgb, u.ribbon.rgb, depth);
              col = mix(col, tint, alpha);
            }
          }
        }
        return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      }`,
    aurora: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        let m = (u.mouse - vec2<f32>(0.5)) * (0.45 * u.pointerStrength);
        let t = u.time * u.param.y;
        let sc = u.param.x;
        let n1 = fbm(vec2<f32>(uv.x * 2.4 * sc + t + m.x, uv.y * 1.4 - t * 0.6));
        let n2 = fbm(vec2<f32>(uv.x * 3.8 * sc - t * 0.7, uv.y * 2.0 + n1 * 1.5 + m.y));
        let band = smoothstep(0.15, 0.85, 1.0 - abs(uv.y - (0.58 + (n2 - 0.5) * 0.45 + m.y * 0.25)));
        let glow = exp(-length(uv - u.mouse) * 3.6) * 0.22 * u.pointerStrength;
        var col = mix(u.bg.rgb, u.c3.rgb, clamp(band * n1 * 0.85 + glow * 0.5, 0.0, 1.0));
        col = mix(col, u.ribbon.rgb, smoothstep(0.35, 0.9, band * n2 + glow * 0.4));
        col = mix(col, u.c2.rgb, smoothstep(0.6, 1.0, band * n1 * n2 * 1.6 + glow * 0.35));
        return vec4<f32>(col, 1.0);
      }`,
    balatro: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        var p = (in.uv - vec2<f32>(0.5)) * vec2<f32>(u.res.x / max(u.res.y, 1.0), 1.0) * (2.4 * u.param.x);
        let m = (u.mouse - vec2<f32>(0.5)) * (0.75 * u.pointerStrength);
        p = p + m * (0.45 * u.pointerStrength) / (length(p - m) + 0.55);
        let len = length(p);
        let ang = atan2(p.y, p.x) + u.time * u.param.y - 1.4 * len;
        var q = vec2<f32>(cos(ang), sin(ang)) * len;
        let tStep = u.time * (u.param.y * 1.7);
        for (var i = 0; i < 4; i = i + 1) {
          q = q + sin(q.yx * 1.6 + vec2<f32>(tStep + f32(i))) * 0.35;
        }
        let v = 0.5 + 0.5 * sin(q.x * 3.0 + q.y * 2.4);
        var col = mix(u.bg.rgb, u.c3.rgb, smoothstep(0.0, 0.55, v));
        col = mix(col, u.ribbon.rgb, smoothstep(0.35, 0.85, v));
        col = mix(col, u.c2.rgb, smoothstep(0.72, 1.0, v));
        return vec4<f32>(col, 1.0);
      }`,
    "dark-veil": `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        let t = u.time * u.param.y;
        let m = (u.mouse - vec2<f32>(0.5)) * u.pointerStrength;
        let w = fbm(uv * (2.6 * u.param.x) + vec2<f32>(t, -t * 0.5) + m * 0.25);
        let d = length(uv - u.mouse);
        var veil = exp(-abs(uv.y - 0.5 - (w - 0.5) * 0.55 - m.y * 0.16) * 5.0);
        veil = veil + 0.32 * u.pointerStrength * exp(-d * 3.5);
        var col = mix(u.bg.rgb, u.ribbon.rgb, clamp(veil * 0.85, 0.0, 1.0));
        col = mix(col, u.c2.rgb, clamp(pow(clamp(veil, 0.0, 1.0), 3.0) * 0.45, 0.0, 1.0));
        return vec4<f32>(col, 1.0);
      }`,
    silk: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv * (2.2 * u.param.x);
        let t = u.time * u.param.y;
        let m = (u.mouse - vec2<f32>(0.5)) * u.pointerStrength;
        let f = sin(uv.x * 3.0 + t + m.y * 1.4 + sin(uv.y * 2.5 - t * 0.7)) * 0.5 + 0.5;
        let f2 = sin(uv.y * 4.0 - t * 0.8 + f * 2.4 + m.x * 2.4) * 0.5 + 0.5;
        let sheen = pow(f * f2, 2.2);
        var col = mix(u.bg.rgb, u.c3.rgb, f * 0.55);
        col = mix(col, u.ribbon.rgb, f2 * 0.65);
        col = mix(col, u.c2.rgb, clamp(sheen * 0.55 * u.param.z, 0.0, 1.0));
        return vec4<f32>(col, 1.0);
      }`,
    "tmobile-velvet": `${WGSL_HEADER}
      fn sq(x: f32) -> f32 { return x * x; }
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = vec2<f32>(in.uv.x, 1.0 - in.uv.y);
        let t = u.time * (0.45 + 0.85 * u.param.y);
        let m = (u.mouse - vec2<f32>(0.5)) * u.pointerStrength;

        let grain = sin(uv.y * 540.0 + sin(uv.x * 16.0 + t * 0.2) * 1.3) * 0.5 + 0.5;
        let grain2 = sin(uv.y * 1120.0 - uv.x * 9.0) * 0.5 + 0.5;
        let metal = (grain * 0.65 + grain2 * 0.35 - 0.5) * 0.014;
        let base = max(u.bg.rgb, vec3<f32>(0.014, 0.0, 0.022)) + vec3<f32>(metal * 0.85, metal * 0.3, metal * 0.65);

        let trCenter = vec2<f32>(0.96, 0.04) + m * vec2<f32>(-0.08, 0.06);
        let tlCenter = vec2<f32>(0.06, 0.08) + m * vec2<f32>(0.06, 0.05);
        let trD = (uv - trCenter) * vec2<f32>(1.05, 1.45);
        let tlD = (uv - tlCenter) * vec2<f32>(1.15, 1.5);
        let trGlow = exp(-dot(trD, trD) * 2.6);
        let tlGlow = exp(-dot(tlD, tlD) * 3.4);
        let breathe = 0.88 + 0.12 * sin(t * 0.75);
        let plumDeep = mix(vec3<f32>(0.086, 0.0, 0.063), u.ribbon.rgb * 0.22, 0.28);
        let plumMid = mix(vec3<f32>(0.176, 0.0, 0.098), u.ribbon.rgb * 0.36, 0.36);
        var col = base + plumDeep * (trGlow * 0.58 + tlGlow * 0.42) * breathe;

        let arcOrigin = vec2<f32>(0.95, 0.06) + m * vec2<f32>(-0.06, 0.05);
        let d = (uv - arcOrigin) * vec2<f32>(0.86, 1.12);
        let r = length(d);
        let ang = atan2(d.y, d.x);
        let wave = 0.016 * sin(ang * 3.2 - t * 1.15) + 0.008 * cos(ang * 5.0 + t * 0.72);
        let rw = r + wave;

        let pDist = rw - 0.88;
        let pTrough = exp(-sq((pDist - 0.085) / 0.095)) * 0.82 + exp(-sq((pDist + 0.115) / 0.095)) * 0.85;
        let pFlank = exp(-sq(pDist / 0.105));
        let pCore = exp(-sq((pDist - 0.005) / 0.046));
        let pGlint = pow(max(0.0, 0.5 + 0.5 * sin(ang * 2.4 - t * 1.35 + m.x * 2.4)), 3.0);

        let sDist = rw - 1.07;
        let sFlank = exp(-sq(sDist / 0.052));
        let sCore = exp(-sq(sDist / 0.022));
        let sGlint = pow(max(0.0, 0.5 + 0.5 * sin(ang * 3.0 + t * 1.05 - m.y * 2.0)), 3.0);

        let uDist = rw - 0.43;
        let uFold = exp(-sq(uDist / 0.16)) * smoothstep(-0.3, 0.8, uv.x - uv.y * 0.45);
        let uCrest = exp(-sq((uDist - 0.015) / 0.06)) * smoothstep(0.1, 0.9, uv.x);

        col = mix(col, vec3<f32>(0.0, 0.0, 0.006), clamp(pTrough, 0.0, 0.92));
        let magentaBody = mix(vec3<f32>(0.43, 0.0, 0.22), u.ribbon.rgb * 0.48, 0.45);
        let magentaBright = mix(vec3<f32>(0.62, 0.0, 0.32), mix(u.ribbon.rgb, u.c2.rgb, 0.25) * 0.65, 0.42);

        col = col + plumMid * (uFold * 0.26 * breathe) + magentaBody * (uCrest * 0.12 * (0.75 + 0.25 * sin(t * 0.9 + ang * 2.0)));
        col = col + plumMid * (pFlank * 0.40) + magentaBody * (pCore * (0.48 + 0.22 * pGlint));
        col = col + magentaBright * (pow(max(0.0, pCore), 2.0) * (0.14 + 0.20 * pGlint));
        col = col + plumMid * (sFlank * 0.26) + magentaBody * (sCore * (0.32 + 0.18 * sGlint));

        let sweepPos = 0.5 + 0.58 * sin(t * 0.55) + m.x * 0.35;
        let diag = uv.x * 0.72 + uv.y * 0.45;
        let sheenBand = exp(-sq((diag - sweepPos) / 0.16));
        let platinum = vec3<f32>(0.90, 0.84, 0.89);
        let sheenMask = 0.04 + 0.48 * (pCore + sCore * 0.6 + uCrest * 0.45);
        col = col + platinum * (sheenBand * sheenMask * 0.14);

        let vig = 1.0 - smoothstep(0.22, 1.05, length((uv - vec2<f32>(0.5, 0.45)) * vec2<f32>(1.05, 1.15)));
        col = col * (0.82 + 0.16 * vig);
        return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      }`,
    plasma: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let p = (in.uv - vec2<f32>(0.5)) * (3.5 * u.param.x);
        let t = u.time * u.param.y;
        let pm = (u.mouse - vec2<f32>(0.5)) * (2.4 * u.pointerStrength);
        var v = sin(p.x + t) + sin(p.y - t * 0.8) + sin((p.x + p.y) * 0.9 + t * 0.6);
        v = v + sin(length(p - pm) * 2.5 - t * 1.1) * (0.65 + 0.35 * u.pointerStrength);
        v = v * 0.25 + 0.5;
        var col = mix(u.c3.rgb, u.ribbon.rgb, smoothstep(0.15, 0.65, v));
        col = mix(col, u.c2.rgb, smoothstep(0.6, 0.98, v));
        col = mix(u.bg.rgb, col, 0.85);
        return vec4<f32>(col, 1.0);
      }`,
    iridescence: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = (in.uv - vec2<f32>(0.5)) * (2.6 * u.param.x) + (u.mouse - vec2<f32>(0.5)) * (0.65 * u.pointerStrength);
        let t = u.time * u.param.y * 0.4;
        var a = 0.0;
        var d = 0.0;
        for (var i = 0; i < 4; i = i + 1) {
          let fi = f32(i);
          a = a + cos(fi - d - a * uv.x);
          d = d + sin(uv.y * (fi + 1.0) + a + t);
        }
        let rainbow = vec3<f32>(0.5) + 0.5 * cos(vec3<f32>(d, a, d + a) + vec3<f32>(0.0, 2.0, 4.0));
        let col = mix(u.bg.rgb, mix(rainbow, u.ribbon.rgb, 0.4), 0.72);
        return vec4<f32>(col, 1.0);
      }`,
    "liquid-chrome": `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        var p = (in.uv - vec2<f32>(0.5)) * (2.8 * u.param.x);
        let t = u.time * u.param.y;
        let m = (u.mouse - vec2<f32>(0.5)) * (2.6 * u.pointerStrength);
        for (var i = 1; i <= 4; i = i + 1) {
          let fi = f32(i);
          let inv = 0.28 / fi;
          p.x = p.x + inv * sin(fi * p.y + t + m.x);
          p.y = p.y + inv * cos(fi * p.x - t + m.y);
        }
        let chrome = 0.5 + 0.5 * sin((p.x + p.y) * 2.5);
        let c2 = chrome * chrome;
        let spec = c2 * c2;
        var col = mix(u.bg.rgb, u.c3.rgb * 0.9, chrome * 0.65);
        col = mix(col, mix(u.ribbon.rgb, vec3<f32>(1.0), 0.35), clamp(spec * 0.75, 0.0, 1.0));
        return vec4<f32>(col, 1.0);
      }`,
    dither: `${WGSL_HEADER}
      fn bayer4(p: vec2<f32>) -> f32 {
        let c = floor(p - floor(p * 0.25) * 4.0);
        let hi = floor(c * 0.5);
        let lo = c - hi * 2.0;
        let b0 = abs(lo.x - lo.y);
        let b1 = lo.y;
        let b2 = abs(hi.x - hi.y);
        let b3 = hi.y;
        return (b0 * 8.0 + b1 * 4.0 + b2 * 2.0 + b3) * (1.0 / 16.0);
      }
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        var w = fbm(uv * (3.0 * u.param.x) + vec2<f32>(u.time * u.param.y, -u.time * (u.param.y * 0.6)));
        w = w + 0.28 * u.pointerStrength * exp(-length(uv - u.mouse) * 4.0);
        let thr = bayer4(in.pos.xy * 0.5);
        let q = select(0.0, 1.0, clamp(w, 0.0, 1.0) >= thr);
        let col = mix(u.bg.rgb, mix(u.c3.rgb, u.ribbon.rgb, uv.x), q * 0.85);
        return vec4<f32>(col, 1.0);
      }`,
    "color-bends": `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        let t = u.time * u.param.y;
        let m = (u.mouse - vec2<f32>(0.5)) * u.pointerStrength;
        let bend = sin(uv.x * (4.5 * u.param.x) + t + m.x * 1.1) * 0.22 + cos(uv.y * 3.2 - t * 0.7) * 0.18;
        let d = uv.y + bend + m.y * 0.28;
        var col = mix(u.c3.rgb, u.ribbon.rgb, smoothstep(0.1, 0.55, d));
        col = mix(col, u.c2.rgb, smoothstep(0.5, 0.92, d));
        col = mix(u.bg.rgb, col, 0.75);
        return vec4<f32>(col, 1.0);
      }`,
    grainient: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        let t = u.time * u.param.y;
        let n = fbm(uv * (2.2 * u.param.x) + vec2<f32>(t, t * 0.6) + (u.mouse - vec2<f32>(0.5)) * (0.55 * u.pointerStrength));
        var col = mix(u.c3.rgb, u.ribbon.rgb, smoothstep(0.2, 0.65, n));
        col = mix(col, u.c2.rgb, smoothstep(0.55, 0.95, n));
        let grain = (hash21(in.pos.xy + vec2<f32>(fract(u.time))) - 0.5) * 0.08;
        col = mix(u.bg.rgb, col, 0.78) + vec3<f32>(grain);
        return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      }`,
    galaxy: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = (in.uv - vec2<f32>(0.5)) * vec2<f32>(u.res.x / max(u.res.y, 1.0), 1.0);
        let par = (u.mouse - vec2<f32>(0.5)) * (0.24 * u.pointerStrength);
        var col = u.bg.rgb;
        let neb = fbm((uv + par * 0.45) * 2.2 + vec2<f32>(u.time * 0.03));
        col = mix(col, mix(u.c3.rgb, u.ribbon.rgb, neb), clamp(neb * 0.32, 0.0, 1.0));
        for (var layer = 0; layer < 3; layer = layer + 1) {
          let fl = f32(layer + 1);
          let g = (uv + par * fl * 0.35 + vec2<f32>(0.0, u.time * (0.04 * u.param.y) * fl)) * (14.0 * fl * u.param.x);
          let id = floor(g);
          let f = fract(g) - vec2<f32>(0.5);
          let rnd = hash21(id + vec2<f32>(fl * 31.7));
          if (rnd > 0.86) {
            let tw = 0.6 + 0.4 * sin(u.time * (2.0 + rnd * 4.0) + rnd * 20.0);
            let star = (1.0 - smoothstep(0.0, 0.18, length(f))) * tw;
            col = mix(col, mix(u.ribbon.rgb, vec3<f32>(1.0), 0.5), clamp(star * (0.9 / fl), 0.0, 1.0));
          }
        }
        return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      }`,
    beams: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        let m = (u.mouse - vec2<f32>(0.5)) * u.pointerStrength;
        let src = vec2<f32>(0.3 + m.x * 0.45, 1.1 + m.y * 0.15);
        let d = uv - src;
        let ang = atan2(d.y, d.x);
        let rays = 0.5 + 0.5 * sin(ang * (14.0 * u.param.x) + u.time * u.param.y + fbm(vec2<f32>(ang * 3.0, u.time * 0.2)) * 2.0);
        let fade = exp(-length(d) * 1.15);
        var col = mix(u.bg.rgb, u.ribbon.rgb, rays * fade * 0.85);
        col = mix(col, u.c2.rgb, clamp(rays * rays * rays * fade * 0.5, 0.0, 1.0));
        return vec4<f32>(col, 1.0);
      }`,
    "crt-warp": `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        var p = in.uv * 2.0 - vec2<f32>(1.0);
        p = p * (1.0 + 0.08 * dot(p, p));
        let uv = p * 0.5 + vec2<f32>(0.5);
        let t = u.time * u.param.y;
        let m = (u.mouse - vec2<f32>(0.5)) * (0.24 * u.pointerStrength);
        var pl = fbm((uv + m) * (4.0 * u.param.x) + vec2<f32>(t * 0.4, -t * 0.3));
        pl = pl + 0.18 * u.pointerStrength * exp(-length(uv - u.mouse) * 4.2);
        let scan = 0.85 + 0.15 * sin(uv.y * u.res.y * 1.1);
        let col = mix(u.bg.rgb, mix(u.c3.rgb, u.ribbon.rgb, clamp(pl, 0.0, 1.0)), 0.8) * scan;
        let vig = 1.0 - smoothstep(0.45, 1.35, length(p));
        return vec4<f32>(col * vig, 1.0);
      }`,
    topography: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv * (2.4 * u.param.x);
        var h = fbm(uv + vec2<f32>(u.time * (u.param.y * 0.35), -u.time * (u.param.y * 0.22)));
        h = h + 0.32 * u.pointerStrength * exp(-length(in.uv - u.mouse) * 4.0);
        let lines = abs(fract(h * 14.0) - 0.5);
        let contour = 1.0 - smoothstep(0.015, 0.08, lines);
        let col = mix(u.bg.rgb, mix(u.c3.rgb, u.ribbon.rgb, clamp(h, 0.0, 1.0)), contour * 0.85);
        return vec4<f32>(col, 1.0);
      }`,
    waves: `${WGSL_HEADER}
      @fragment
      fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
        let uv = in.uv;
        var col = u.bg.rgb;
        for (var i = 0; i < 6; i = i + 1) {
          let fi = f32(i);
          var y = 0.16 + fi * 0.135;
          y = y + 0.055 * sin(uv.x * (5.0 * u.param.x) + u.time * (u.param.y + fi * 0.08) + fi * 1.1);
          y = y + (0.045 * u.pointerStrength) * exp(-abs(uv.x - u.mouse.x) * 4.0) * (u.mouse.y - 0.5);
          let line = 1.0 - smoothstep(0.002, 0.014, abs(uv.y - y));
          col = mix(col, mix(u.c3.rgb, u.ribbon.rgb, fi / 5.0), clamp(line * 0.8, 0.0, 1.0));
        }
        return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      }`,
  };

  // Self-contained worker entry point serialized into an inline Blob URL so
  // WebGPU/WebGL2 shader compilation, animation frames, and Canvas2D rendering
  // run completely off the Electron renderer main thread.
  function workerMain() {
    let canvas = null;
    let gl = null;
    let ctx2d = null;
    let wgpuDevice = null;
    let wgpuCtx = null;
    let wgpuFormat = "bgra8unorm";
    let wgpuUniformBuf = null;
    let wgpuBindGroupLayout = null;
    let wgpuBindGroup = null;
    let wgpuPipelines = new Map();
    let wgpuUniformData = new Float32Array(32);
    let backend = "none";
    let fallback2D = false;
    let glProgram = null;
    let glActiveShaderId = null;
    let glProgramCache = new Map();
    let glQuadBuf = null;
    let glUniforms = null;
    let glStaticUniformsDirty = true;
    let vertSrc = "";
    let shaders = {};
    let wgslShaders = {};
    let shaderKey = "none";
    let param = [1.0, 0.24, 1.0];
    let palette = {
      main: [0.66, 0.33, 0.97],
      warm: [0.85, 0.38, 0.72],
      cool: [0.42, 0.42, 0.92],
      bg: [0.04, 0.04, 0.06],
      ribbon: [0.66, 0.33, 0.97],
    };
    let paletteCss = null;
    let maxFps = 0;
    let baseWidth = 64;
    let baseHeight = 64;
    let baseScale = 0.75;
    let adaptiveScale = 1.0;
    let slowWindows = 0;
    let fastWindows = 0;
    let pointerStrength = 0.35;
    let mouseX = 0.5;
    let mouseY = 0.5;
    let targetMouseX = 0.5;
    let targetMouseY = 0.5;
    let paused = false;
    let rafId = 0;
    let lastFrameMs = 0;
    let simTimeSec = 0;
    let snowFlakes = [];
    let antiParticles = [];
    let perfWindowStart = 0;
    let perfFrames = 0;
    let emaFrameMs = 8.3;
    let emaWorkMs = 1.5;
    let measuredFps = 0;
    let lastPerfReportAt = 0;
    let lastReportedFps = -1;
    let lastReportedScale = -1;
    let initEpoch = 0;

    const scheduleFrame =
      typeof self.requestAnimationFrame === "function"
        ? (fn) => self.requestAnimationFrame(fn)
        : (fn) => self.setTimeout(() => fn(performance.now()), 8);

    const cancelFrame =
      typeof self.cancelAnimationFrame === "function"
        ? (id) => self.cancelAnimationFrame(id)
        : (id) => self.clearTimeout(id);

    function toCss(c, a) {
      return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    }

    function refreshPaletteCss() {
      const rib = palette.ribbon || palette.main;
      paletteCss = {
        bg: toCss(palette.bg, 1),
        bg0: toCss(palette.bg, 0),
        main85: toCss(rib, 0.85),
        main72: toCss(rib, 0.72),
        main45: toCss(rib, 0.45),
        main24: toCss(rib, 0.24),
        warm85: toCss(palette.warm, 0.85),
        warm68: toCss(palette.warm, 0.68),
        cool32: toCss(palette.cool, 0.32),
      };
    }

    function applyEffectiveCanvasSize() {
      if (!canvas) return;
      const w = Math.max(64, Math.floor(baseWidth * adaptiveScale));
      const h = Math.max(64, Math.floor(baseHeight * adaptiveScale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        if (gl) {
          gl.viewport(0, 0, w, h);
          glStaticUniformsDirty = true;
        }
      }
    }

    function stopLoop() {
      if (rafId) {
        cancelFrame(rafId);
        rafId = 0;
      }
      lastFrameMs = 0;
      perfWindowStart = 0;
      perfFrames = 0;
    }

    function startLoop() {
      if (paused || rafId || !canvas || backend === "none") return;
      lastFrameMs = 0;
      perfWindowStart = performance.now();
      perfFrames = 0;
      rafId = scheduleFrame(tick);
    }

    function compileShader(context, type, src) {
      const sh = context.createShader(type);
      context.shaderSource(sh, src);
      context.compileShader(sh);
      if (!context.getShaderParameter(sh, context.COMPILE_STATUS)) {
        context.deleteShader(sh);
        return null;
      }
      return sh;
    }

    function ensureWebGLProgram(key) {
      if (!gl) return false;
      if (glActiveShaderId === key && glProgram) return true;
      const cached = glProgramCache.get(key);
      if (cached) {
        glProgram = cached.prog;
        glUniforms = cached.uniforms;
        glActiveShaderId = key;
        gl.useProgram(glProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
        if (glUniforms.aPos >= 0) {
          gl.enableVertexAttribArray(glUniforms.aPos);
          gl.vertexAttribPointer(glUniforms.aPos, 2, gl.FLOAT, false, 0, 0);
        }
        glStaticUniformsDirty = true;
        return true;
      }
      const fragSrc = shaders[key];
      if (!fragSrc) return false;
      const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
      if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        return false;
      }
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return false;
      }
      const uniforms = {
        aPos: gl.getAttribLocation(prog, "a_pos"),
        uRes: gl.getUniformLocation(prog, "u_res"),
        uTime: gl.getUniformLocation(prog, "u_time"),
        uMouse: gl.getUniformLocation(prog, "u_mouse"),
        uPointerStrength: gl.getUniformLocation(prog, "u_pointer_strength"),
        uC1: gl.getUniformLocation(prog, "u_c1"),
        uC2: gl.getUniformLocation(prog, "u_c2"),
        uC3: gl.getUniformLocation(prog, "u_c3"),
        uBg: gl.getUniformLocation(prog, "u_bg"),
        uRibbon: gl.getUniformLocation(prog, "u_ribbon"),
        uParam: gl.getUniformLocation(prog, "u_param"),
      };
      glProgramCache.set(key, { prog, uniforms });
      glProgram = prog;
      glActiveShaderId = key;
      glUniforms = uniforms;
      gl.useProgram(glProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
      if (glUniforms.aPos >= 0) {
        gl.enableVertexAttribArray(glUniforms.aPos);
        gl.vertexAttribPointer(glUniforms.aPos, 2, gl.FLOAT, false, 0, 0);
      }
      glStaticUniformsDirty = true;
      return true;
    }

    async function ensureWebGPUPipeline(key) {
      if (!wgpuDevice || !wgpuBindGroupLayout) return null;
      const cached = wgpuPipelines.get(key);
      if (cached) return cached;
      const code = wgslShaders[key];
      if (!code) return null;
      try {
        const hasErrorScope =
          typeof wgpuDevice.pushErrorScope === "function" &&
          typeof wgpuDevice.popErrorScope === "function";
        if (hasErrorScope) wgpuDevice.pushErrorScope("validation");
        const mod = wgpuDevice.createShaderModule({ code });
        if (typeof mod.getCompilationInfo === "function") {
          const info = await mod.getCompilationInfo();
          if (Array.isArray(info?.messages) && info.messages.some((m) => m?.type === "error")) {
            if (hasErrorScope) {
              try { await wgpuDevice.popErrorScope(); } catch {}
            }
            return null;
          }
        }
        const layout = wgpuDevice.createPipelineLayout({ bindGroupLayouts: [wgpuBindGroupLayout] });
        const pipeline = wgpuDevice.createRenderPipeline({
          layout,
          vertex: { module: mod, entryPoint: "vs_main" },
          fragment: {
            module: mod,
            entryPoint: "fs_main",
            targets: [{ format: wgpuFormat }],
          },
          primitive: { topology: "triangle-list" },
        });
        if (hasErrorScope) {
          const valErr = await wgpuDevice.popErrorScope();
          if (valErr) return null;
        }
        wgpuPipelines.set(key, pipeline);
        return pipeline;
      } catch {
        return null;
      }
    }

    async function initWebGPU(epoch) {
      if (typeof navigator === "undefined" || !navigator.gpu || !canvas) return false;
      if (!wgslShaders[shaderKey]) return false;
      try {
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
        if (!adapter || epoch !== initEpoch) return false;
        const device = await adapter.requestDevice();
        if (!device || epoch !== initEpoch) return false;
        const ctx = canvas.getContext("webgpu");
        if (!ctx || epoch !== initEpoch) return false;
        const format = typeof navigator.gpu.getPreferredCanvasFormat === "function"
          ? navigator.gpu.getPreferredCanvasFormat()
          : "bgra8unorm";
        ctx.configure({ device, format, alphaMode: "opaque" });

        const uniformBuf = device.createBuffer({
          size: 128,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const bgl = device.createBindGroupLayout({
          entries: [
            {
              binding: 0,
              visibility: GPUShaderStage.FRAGMENT,
              buffer: { type: "uniform" },
            },
          ],
        });
        const bg = device.createBindGroup({
          layout: bgl,
          entries: [{ binding: 0, resource: { buffer: uniformBuf } }],
        });

        wgpuDevice = device;
        wgpuCtx = ctx;
        wgpuFormat = format;
        wgpuUniformBuf = uniformBuf;
        wgpuBindGroupLayout = bgl;
        wgpuBindGroup = bg;
        wgpuPipelines = new Map();

        if (!(await ensureWebGPUPipeline(shaderKey)) || epoch !== initEpoch) {
          wgpuDevice = null;
          wgpuCtx = null;
          return false;
        }

        device.lost?.then?.(() => {
          if (epoch !== initEpoch) return;
          wgpuDevice = null;
          wgpuCtx = null;
          wgpuPipelines.clear();
          self.postMessage({ type: "wgpu-lost" });
        });

        backend = "webgpu";
        return true;
      } catch {
        wgpuDevice = null;
        wgpuCtx = null;
        return false;
      }
    }

    function initWebGLSync() {
      if (!canvas) return false;
      // preserveDrawingBuffer: false enables zero-copy swapchain presentation;
      // powerPreference: "high-performance" avoids slow iGPU throttling on hybrid rigs.
      const glOpts = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance",
      };
      gl = canvas.getContext("webgl2", glOpts);
      if (gl) {
        backend = "webgl2-worker";
      } else {
        gl = canvas.getContext("webgl", glOpts) || null;
        if (gl) backend = "webgl-worker";
      }
      if (!gl) return false;
      try {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        const rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
        if (/swiftshader|llvmpipe|software|mesa offscreen/i.test(rendererStr)) {
          adaptiveScale = Math.min(adaptiveScale, 0.45);
          maxFps = maxFps > 0 ? Math.min(maxFps, 15) : 15;
          applyEffectiveCanvasSize();
        }
      } catch {}
      glQuadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.viewport(0, 0, canvas.width, canvas.height);
      return ensureWebGLProgram(shaderKey);
    }

    function initCanvas2D(key) {
      if (key === "2d-snow") {
        snowFlakes = Array.from({ length: 110 }, () => ({
          x: Math.random(),
          y: Math.random(),
          z: 0.35 + Math.random() * 0.65,
          vx: (Math.random() - 0.5) * 0.02,
        }));
      } else if (key === "2d-antigravity") {
        antiParticles = Array.from({ length: 90 }, (_, i) => ({
          ang: (i / 90) * Math.PI * 2,
          rad: 0.14 + Math.random() * 0.34,
          spd: 0.25 + Math.random() * 0.45,
          size: 1.5 + Math.random() * 2.5,
        }));
      }
    }

    function renderCanvas2D(dt) {
      if (!ctx2d || !canvas) return;
      if (!paletteCss) refreshPaletteCss();
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.fillStyle = paletteCss.bg;
      ctx2d.fillRect(0, 0, w, h);

      if (shaderKey === "2d-snow") {
        ctx2d.fillStyle = paletteCss.main85;
        for (let i = 0; i < snowFlakes.length; i++) {
          const f = snowFlakes[i];
          f.y += dt * (0.045 + f.z * 0.085);
          f.x += dt * (f.vx + Math.sin(simTimeSec + f.z * 8) * 0.012);
          if (pointerStrength > 0) {
            const dx = f.x - mouseX;
            const dy = f.y - mouseY;
            const d2 = dx * dx + dy * dy;
            if (d2 < 0.012 && d2 > 0.00001) {
              f.x += (dx / Math.sqrt(d2)) * dt * 0.22 * pointerStrength;
            }
          }
          if (f.y > 1.02) {
            f.y = -0.02;
            f.x = Math.random();
          }
          if (f.x < 0) f.x += 1;
          if (f.x > 1) f.x -= 1;
          const sz = Math.max(2, f.z * 4.5);
          ctx2d.fillRect(f.x * w, f.y * h, sz, sz);
        }
      } else if (shaderKey === "2d-antigravity") {
        const follow = Math.min(1, pointerStrength);
        const cx = (0.5 + (mouseX - 0.5) * follow) * w;
        const cy = (0.5 + (mouseY - 0.5) * follow) * h;
        const minDim = Math.min(w, h);
        // Batch particles into two fill calls (main vs warm) instead of 90 draw calls.
        ctx2d.fillStyle = paletteCss.main85;
        ctx2d.beginPath();
        for (let i = 0; i < antiParticles.length; i++) {
          const p = antiParticles[i];
          p.ang += dt * p.spd;
          if (p.size > 2.8) continue;
          const r = p.rad * minDim * (0.85 + 0.15 * Math.sin(simTimeSec * 1.4 + p.ang * 3));
          const px = cx + Math.cos(p.ang) * r;
          const py = cy + Math.sin(p.ang) * r;
          ctx2d.moveTo(px + p.size, py);
          ctx2d.arc(px, py, p.size, 0, Math.PI * 2);
        }
        ctx2d.fill();

        ctx2d.fillStyle = paletteCss.warm85;
        ctx2d.beginPath();
        for (let i = 0; i < antiParticles.length; i++) {
          const p = antiParticles[i];
          if (p.size <= 2.8) continue;
          const r = p.rad * minDim * (0.85 + 0.15 * Math.sin(simTimeSec * 1.4 + p.ang * 3));
          const px = cx + Math.cos(p.ang) * r;
          const py = cy + Math.sin(p.ang) * r;
          ctx2d.moveTo(px + p.size, py);
          ctx2d.arc(px, py, p.size, 0, Math.PI * 2);
        }
        ctx2d.fill();
      } else if (shaderKey === "2d-dots") {
        const step = Math.max(18, Math.round(Math.min(w, h) / 26));
        const mx = mouseX * w;
        const my = mouseY * h;
        const invDecay = 1 / (step * 4.2);
        const warmPts = [];
        ctx2d.fillStyle = paletteCss.main45;
        ctx2d.beginPath();
        for (let y = step / 2; y < h; y += step) {
          for (let x = step / 2; x < w; x += step) {
            let pull = 0;
            let ox = x;
            let oy = y;
            if (pointerStrength > 0) {
              const dx = x - mx;
              const dy = y - my;
              const dist = Math.sqrt(dx * dx + dy * dy);
              pull = Math.exp(-dist * invDecay) * pointerStrength;
              ox = x + (dx / (dist + 1)) * pull * step * 0.55;
              oy = y + (dy / (dist + 1)) * pull * step * 0.55;
            }
            const r = Math.max(1, 1.6 + pull * 3.0 + 0.5 * Math.sin(simTimeSec * 2.0 + (x + y) * 0.01));
            if (pull > 0.25) {
              warmPts.push(ox, oy, r);
            } else {
              ctx2d.moveTo(ox + r, oy);
              ctx2d.arc(ox, oy, r, 0, Math.PI * 2);
            }
          }
        }
        ctx2d.fill();
        if (warmPts.length > 0) {
          ctx2d.fillStyle = paletteCss.warm85;
          ctx2d.beginPath();
          for (let i = 0; i < warmPts.length; i += 3) {
            const ox = warmPts[i];
            const oy = warmPts[i + 1];
            const r = warmPts[i + 2];
            ctx2d.moveTo(ox + r, oy);
            ctx2d.arc(ox, oy, r, 0, Math.PI * 2);
          }
          ctx2d.fill();
        }
      }
    }

    function renderCanvas2DFallback() {
      if (!ctx2d || !canvas) return;
      if (!paletteCss) refreshPaletteCss();
      const w = canvas.width;
      const h = canvas.height;
      const t = simTimeSec * (param[1] || 0.24) * 1.8;
      const mx = (mouseX - 0.5) * pointerStrength;
      const my = (mouseY - 0.5) * pointerStrength;

      ctx2d.fillStyle = paletteCss.bg;
      ctx2d.fillRect(0, 0, w, h);

      const x1 = w * (0.3 + 0.22 * Math.sin(t * 0.9) + mx * 0.18);
      const y1 = h * (0.32 + 0.2 * Math.cos(t * 0.7) + my * 0.18);
      const g1 = ctx2d.createRadialGradient(x1, y1, 0, x1, y1, Math.max(w, h) * 0.65);
      g1.addColorStop(0, paletteCss.main72);
      g1.addColorStop(0.55, paletteCss.cool32);
      g1.addColorStop(1, paletteCss.bg0);
      ctx2d.fillStyle = g1;
      ctx2d.fillRect(0, 0, w, h);

      const x2 = w * (0.72 + 0.2 * Math.cos(t * 0.8) - mx * 0.15);
      const y2 = h * (0.68 + 0.22 * Math.sin(t * 0.6) - my * 0.15);
      const g2 = ctx2d.createRadialGradient(x2, y2, 0, x2, y2, Math.max(w, h) * 0.6);
      g2.addColorStop(0, paletteCss.warm68);
      g2.addColorStop(0.5, paletteCss.main24);
      g2.addColorStop(1, paletteCss.bg0);
      ctx2d.fillStyle = g2;
      ctx2d.fillRect(0, 0, w, h);
    }

    function renderWebGPU() {
      if (!wgpuDevice || !wgpuCtx || !canvas) return;
      const pipeline = wgpuPipelines.get(shaderKey);
      if (!pipeline) return;
      const rib = palette.ribbon || palette.main;
      const d = wgpuUniformData;
      d[0] = canvas.width;
      d[1] = canvas.height;
      d[2] = simTimeSec;
      d[3] = pointerStrength;
      d[4] = mouseX;
      d[5] = 1.0 - mouseY;
      d[6] = 0;
      d[7] = 0;
      d[8] = palette.main[0];
      d[9] = palette.main[1];
      d[10] = palette.main[2];
      d[11] = 1.0;
      d[12] = palette.warm[0];
      d[13] = palette.warm[1];
      d[14] = palette.warm[2];
      d[15] = 1.0;
      d[16] = palette.cool[0];
      d[17] = palette.cool[1];
      d[18] = palette.cool[2];
      d[19] = 1.0;
      d[20] = palette.bg[0];
      d[21] = palette.bg[1];
      d[22] = palette.bg[2];
      d[23] = 1.0;
      d[24] = rib[0];
      d[25] = rib[1];
      d[26] = rib[2];
      d[27] = 1.0;
      d[28] = param[0];
      d[29] = param[1];
      d[30] = param[2];
      d[31] = 0;

      wgpuDevice.queue.writeBuffer(wgpuUniformBuf, 0, d);
      const encoder = wgpuDevice.createCommandEncoder();
      const view = wgpuCtx.getCurrentTexture().createView();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view,
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: palette.bg[0], g: palette.bg[1], b: palette.bg[2], a: 1 },
          },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, wgpuBindGroup);
      pass.draw(3, 1, 0, 0);
      pass.end();
      wgpuDevice.queue.submit([encoder.finish()]);
    }

    function renderWebGL() {
      if (!gl || !glProgram || !glUniforms || !canvas) return;
      if (glStaticUniformsDirty) {
        const rib = palette.ribbon || palette.main;
        if (glUniforms.uRes) gl.uniform2f(glUniforms.uRes, canvas.width, canvas.height);
        if (glUniforms.uPointerStrength) gl.uniform1f(glUniforms.uPointerStrength, pointerStrength);
        if (glUniforms.uC1) gl.uniform3f(glUniforms.uC1, palette.main[0], palette.main[1], palette.main[2]);
        if (glUniforms.uC2) gl.uniform3f(glUniforms.uC2, palette.warm[0], palette.warm[1], palette.warm[2]);
        if (glUniforms.uC3) gl.uniform3f(glUniforms.uC3, palette.cool[0], palette.cool[1], palette.cool[2]);
        if (glUniforms.uBg) gl.uniform3f(glUniforms.uBg, palette.bg[0], palette.bg[1], palette.bg[2]);
        if (glUniforms.uRibbon) gl.uniform3f(glUniforms.uRibbon, rib[0], rib[1], rib[2]);
        if (glUniforms.uParam) gl.uniform3f(glUniforms.uParam, param[0], param[1], param[2]);
        glStaticUniformsDirty = false;
      }
      if (glUniforms.uTime) gl.uniform1f(glUniforms.uTime, simTimeSec);
      if (glUniforms.uMouse) gl.uniform2f(glUniforms.uMouse, mouseX, 1.0 - mouseY);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function renderFrame(dt) {
      if (wgpuDevice && wgpuCtx) renderWebGPU();
      else if (ctx2d && fallback2D) renderCanvas2DFallback();
      else if (ctx2d) renderCanvas2D(dt);
      else if (gl) renderWebGL();
    }

    function tick(now) {
      rafId = 0;
      if (paused || !canvas || backend === "none") return;
      if (maxFps > 0 && lastFrameMs) {
        const minInterval = 1000 / maxFps;
        if (now - lastFrameMs < minInterval - 1.0) {
          rafId = scheduleFrame(tick);
          return;
        }
      }
      const frameDeltaMs = lastFrameMs ? Math.max(0.5, now - lastFrameMs) : 8.33;
      const dt = Math.min(0.05, Math.max(0.001, frameDeltaMs / 1000));
      lastFrameMs = now;
      simTimeSec += dt;
      emaFrameMs = emaFrameMs * 0.9 + frameDeltaMs * 0.1;

      if (pointerStrength > 0) {
        const lerpRate = 4.5 + pointerStrength * 4.0;
        const alpha = 1 - Math.exp(-lerpRate * dt);
        mouseX += (targetMouseX - mouseX) * alpha;
        mouseY += (targetMouseY - mouseY) * alpha;
      } else {
        mouseX = 0.5;
        mouseY = 0.5;
      }

      const renderStart = performance.now();
      renderFrame(dt);
      const workMs = performance.now() - renderStart;
      emaWorkMs = emaWorkMs * 0.9 + workMs * 0.1;

      perfFrames += 1;
      if (!perfWindowStart) perfWindowStart = now;
      const winElapsed = now - perfWindowStart;
      if (winElapsed >= 500) {
        measuredFps = Math.round((perfFrames * 1000) / winElapsed);
        perfFrames = 0;
        perfWindowStart = now;

        // Adaptive resolution scaling: downscale only on sustained heavy load while keeping crisp detail.
        if (backend === "webgpu" || backend === "webgl2-worker") {
          const targetFrameMs = maxFps > 0 ? 1000 / maxFps : 16.67;
          if (emaWorkMs > 12.0 || emaFrameMs > Math.max(33.0, targetFrameMs * 1.8)) {
            slowWindows += 1;
            fastWindows = 0;
            if (slowWindows >= 3 && adaptiveScale > 0.75) {
              adaptiveScale = Math.max(0.75, Number((adaptiveScale - 0.08).toFixed(2)));
              slowWindows = 0;
              applyEffectiveCanvasSize();
            }
          } else if (emaWorkMs < 8.0 && emaFrameMs < Math.max(24.0, targetFrameMs * 1.25)) {
            fastWindows += 1;
            slowWindows = 0;
            if (fastWindows >= 6 && adaptiveScale < 1.0) {
              adaptiveScale = Math.min(1.0, Number((adaptiveScale + 0.05).toFixed(2)));
              fastWindows = 0;
              applyEffectiveCanvasSize();
            }
          } else {
            slowWindows = 0;
            fastWindows = 0;
          }
        }

        const effectiveScale = Number((baseScale * adaptiveScale).toFixed(3));
        if (
          now - lastPerfReportAt >= 5000 ||
          Math.abs(measuredFps - lastReportedFps) >= 4 ||
          effectiveScale !== lastReportedScale
        ) {
          lastPerfReportAt = now;
          lastReportedFps = measuredFps;
          lastReportedScale = effectiveScale;
          self.postMessage({
            type: "perf",
            backend,
            fps: measuredFps,
            frameMs: Number(emaFrameMs.toFixed(2)),
            resolutionScale: effectiveScale,
          });
        }
      }

      rafId = scheduleFrame(tick);
    }

    function dispose() {
      initEpoch += 1;
      stopLoop();
      if (wgpuUniformBuf) {
        try { wgpuUniformBuf.destroy(); } catch {}
      }
      if (wgpuDevice) {
        try { wgpuDevice.destroy(); } catch {}
      }
      wgpuDevice = null;
      wgpuCtx = null;
      wgpuUniformBuf = null;
      wgpuBindGroupLayout = null;
      wgpuBindGroup = null;
      wgpuPipelines.clear();
      if (gl) {
        try {
          for (const entry of glProgramCache.values()) {
            if (entry?.prog) gl.deleteProgram(entry.prog);
          }
          if (glQuadBuf) gl.deleteBuffer(glQuadBuf);
        } catch {}
      }
      glProgramCache.clear();
      gl = null;
      glProgram = null;
      glActiveShaderId = null;
      glQuadBuf = null;
      glUniforms = null;
      glStaticUniformsDirty = true;
      ctx2d = null;
      fallback2D = false;
      canvas = null;
      backend = "none";
    }

    self.onmessage = async (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "init") {
        // Immediately acknowledge alive so main thread knows CSP did not block the blob worker.
        self.postMessage({ type: "alive" });
        dispose();
        const myEpoch = initEpoch;
        canvas = msg.canvas || null;
        vertSrc = msg.vertSrc || "";
        shaders = msg.shaders || {};
        wgslShaders = msg.wgslShaders || {};
        shaderKey = msg.shaderKey || "none";
        param = Array.isArray(msg.param) ? msg.param : [1.0, 0.24, 1.0];
        if (msg.palette) palette = msg.palette;
        refreshPaletteCss();
        maxFps = Number.isFinite(Number(msg.maxFps)) ? Number(msg.maxFps) : 0;
        baseScale = Number.isFinite(Number(msg.baseScale)) ? Number(msg.baseScale) : 0.75;
        adaptiveScale = 1.0;
        slowWindows = 0;
        fastWindows = 0;
        pointerStrength = Number.isFinite(Number(msg.pointerStrength)) ? Number(msg.pointerStrength) : 0.35;
        paused = Boolean(msg.paused);
        if (pointerStrength <= 0) {
          mouseX = 0.5;
          mouseY = 0.5;
          targetMouseX = 0.5;
          targetMouseY = 0.5;
        }
        if (!canvas) {
          self.postMessage({ type: "ready", backend: "none" });
          return;
        }
        baseWidth = Math.max(64, Math.floor(msg.width || 64));
        baseHeight = Math.max(64, Math.floor(msg.height || 64));
        applyEffectiveCanvasSize();

        const needs2D = shaderKey.startsWith("2d-");
        if (needs2D || msg.force2DFallback) {
          ctx2d = canvas.getContext("2d", { alpha: false });
          if (ctx2d) {
            backend = "2d-worker";
            fallback2D = Boolean(msg.force2DFallback && !needs2D);
            if (needs2D) initCanvas2D(shaderKey);
          }
        } else {
          let ok = false;
          if (!msg.disableWebGPU) {
            ok = await initWebGPU(myEpoch);
            if (myEpoch !== initEpoch) return;
          }
          if (!ok) {
            // If WebGPU touched the canvas context and failed, request a fresh canvas for WebGL2.
            ok = initWebGLSync();
            if (!ok) {
              if (!msg.disableWebGPU) {
                dispose();
                self.postMessage({ type: "need-webgl-canvas" });
                return;
              }
              dispose();
              self.postMessage({ type: "need-2d-canvas" });
              return;
            }
          }
        }

        renderFrame(0.008);
        self.postMessage({
          type: "ready",
          backend,
          resolutionScale: Number((baseScale * adaptiveScale).toFixed(3)),
        });
        if (!paused) startLoop();
        return;
      }

      if (msg.type === "update") {
        const prevShader = shaderKey;
        if (typeof msg.shaderKey === "string") shaderKey = msg.shaderKey;
        if (Array.isArray(msg.param)) param = msg.param;
        if (msg.palette) {
          palette = msg.palette;
          refreshPaletteCss();
        }
        if (Number.isFinite(Number(msg.maxFps))) maxFps = Number(msg.maxFps);
        if (Number.isFinite(Number(msg.baseScale))) baseScale = Number(msg.baseScale);
        if (Number.isFinite(Number(msg.pointerStrength))) {
          pointerStrength = Number(msg.pointerStrength);
          if (pointerStrength <= 0) {
            mouseX = 0.5;
            mouseY = 0.5;
            targetMouseX = 0.5;
            targetMouseY = 0.5;
          }
        }
        glStaticUniformsDirty = true;
        if (wgpuDevice && wgpuCtx) {
          const targetShader = shaderKey;
          if (!(await ensureWebGPUPipeline(targetShader))) {
            dispose();
            self.postMessage({ type: "need-webgl-canvas" });
            return;
          }
          if (shaderKey !== targetShader) return;
        } else if (gl && shaderKey !== glActiveShaderId) {
          if (!ensureWebGLProgram(shaderKey)) {
            dispose();
            self.postMessage({ type: "need-2d-canvas" });
            return;
          }
        } else if (ctx2d && !fallback2D && shaderKey !== prevShader) {
          initCanvas2D(shaderKey);
        }
        if (paused || !rafId) renderFrame(0.008);
        self.postMessage({ type: "status", backend });
        return;
      }

      if (msg.type === "resize") {
        if (!canvas) return;
        baseWidth = Math.max(64, Math.floor(msg.width || 64));
        baseHeight = Math.max(64, Math.floor(msg.height || 64));
        if (Number.isFinite(Number(msg.baseScale))) baseScale = Number(msg.baseScale);
        applyEffectiveCanvasSize();
        if (paused || !rafId) renderFrame(0.008);
        return;
      }

      if (msg.type === "pointer") {
        if (pointerStrength > 0) {
          targetMouseX = msg.x;
          targetMouseY = msg.y;
        }
        return;
      }

      if (msg.type === "pause") {
        paused = Boolean(msg.paused);
        if (paused) stopLoop();
        else startLoop();
        return;
      }

      if (msg.type === "dispose") {
        dispose();
      }
    };
  }

  const WORKER_SRC = `(${workerMain.toString()})();`;

  let config = loadConfig();
  let windowVisible = !document.hidden;
  let windowFocused = document.hasFocus ? document.hasFocus() : true;
  let hostEl = null;
  let dimEl = null;
  let canvasEl = null;
  let mediaEl = null;
  let gl = null;
  let ctx2d = null;
  let fallback2D = false;
  let glProgram = null;
  let glActiveShaderId = null;
  let glQuadBuf = null;
  let glUniforms = null;
  let rafId = 0;
  let lastFrameMs = 0;
  let simTimeSec = 0;
  let mouseX = 0.5;
  let mouseY = 0.5;
  let targetMouseX = 0.5;
  let targetMouseY = 0.5;
  let pendingMouseX = 0.5;
  let pendingMouseY = 0.5;
  let hasPendingMouse = false;
  let pointerRafId = 0;
  let pointerListenerAttached = false;
  let resizeTimer = null;
  let snowFlakes = [];
  let antiParticles = [];
  let worker = null;
  let workerBlobUrl = null;
  let workerReady = false;
  let workerBlocked = false;
  let workerReadyTimer = null;
  let workerMode = null;
  let offscreenActive = false;
  let renderGeneration = 0;
  let pendingMediaCancel = null;
  let pendingWorker = null;
  let pendingWorkerBlobUrl = null;
  let pendingCanvasEl = null;
  let pendingWorkerMode = null;
  let pendingWorkerGen = 0;
  let runtimeBackend = "none";
  let cachedPalette = null;
  let cachedPaletteKey = "";
  let cachedPaletteCss = null;
  let lastIsLight = null;
  let perfStats = {
    backend: "none",
    fps: 0,
    frameMs: 0,
    resolutionScale: 0.75,
  };
  let mainPerfWindowStart = 0;
  let mainPerfFrames = 0;
  let mainEmaFrameMs = 8.3;
  let cachedViewportW = window.innerWidth || 1;
  let cachedViewportH = window.innerHeight || 1;
  let lastWorkerW = 0;
  let lastWorkerH = 0;
  let lastWorkerScale = 0;
  let lastWorkerConfigKey = "";
  let prefersReducedMotion = false;
  let reducedMotionMql = null;
  let onReducedMotionChange = null;
  if (typeof window.matchMedia === "function") {
    try {
      reducedMotionMql = window.matchMedia("(prefers-reduced-motion: reduce)");
      prefersReducedMotion = Boolean(reducedMotionMql.matches);
      onReducedMotionChange = (ev) => {
        prefersReducedMotion = Boolean(ev.matches);
        syncLoopState();
      };
      if (typeof reducedMotionMql.addEventListener === "function") {
        reducedMotionMql.addEventListener("change", onReducedMotionChange);
      } else if (typeof reducedMotionMql.addListener === "function") {
        reducedMotionMql.addListener(onReducedMotionChange);
      }
    } catch {}
  }
  const listeners = new Set();

  function getPointerStrength() {
    return Object.prototype.hasOwnProperty.call(POINTER_STRENGTHS, config.pointerMode)
      ? POINTER_STRENGTHS[config.pointerMode]
      : POINTER_STRENGTHS.subtle;
  }

  let pauseUntil = 0;
  let pauseForTimer = null;

  function isPaused() {
    if (!modEnabled || config.id === "none") return true;
    if (!windowVisible || document.hidden) return true;
    if (config.pauseOnBlur && !windowFocused) return true;
    if (pauseUntil > 0 && Date.now() < pauseUntil) return true;
    return false;
  }

  function pauseFor(ms = 350) {
    const duration = Math.max(0, Math.min(5000, Number(ms) || 0));
    if (duration <= 0) return;
    const target = Date.now() + duration;
    if (target <= pauseUntil && pauseForTimer) return;
    if (target > pauseUntil) pauseUntil = target;
    syncLoopState();
    if (pauseForTimer) {
      clearTimeout(pauseForTimer);
      pauseForTimer = null;
    }
    pauseForTimer = setTimeout(() => {
      pauseForTimer = null;
      if (Date.now() < pauseUntil) {
        pauseFor(pauseUntil - Date.now());
        return;
      }
      pauseUntil = 0;
      syncLoopState();
    }, Math.max(1, pauseUntil - Date.now()));
  }

  function isLightTheme() {
    const r = document.documentElement;
    return (
      r.classList.contains("agy-custom-theme-light") ||
      r.classList.contains("agy-theme-light") ||
      r.classList.contains("light") ||
      r.getAttribute("data-theme") === "light"
    );
  }

  function getCurrentPalette() {
    const light = isLightTheme();
    const key = `${config.accent}|${config.bgColor}|${config.ribbonColor}|${light ? "1" : "0"}`;
    if (cachedPalette && cachedPaletteKey === key) return cachedPalette;
    cachedPalette = computePalette(config.accent, light, config.bgColor, config.ribbonColor);
    cachedPaletteKey = key;
    const toCss = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    const rib = cachedPalette.ribbon || cachedPalette.main;
    cachedPaletteCss = {
      bg: toCss(cachedPalette.bg, 1),
      bg0: toCss(cachedPalette.bg, 0),
      main85: toCss(rib, 0.85),
      main72: toCss(rib, 0.72),
      main45: toCss(rib, 0.45),
      main24: toCss(rib, 0.24),
      warm85: toCss(cachedPalette.warm, 0.85),
      warm68: toCss(cachedPalette.warm, 0.68),
      cool32: toCss(cachedPalette.cool, 0.32),
    };
    return cachedPalette;
  }

  function getRuntimeInfo() {
    return {
      offscreenWorker: Boolean(offscreenActive && worker),
      pointerMode: config.pointerMode,
      backend: runtimeBackend,
      paused: isPaused(),
      modEnabled,
      renderGeneration,
      revision: configRevision,
    };
  }

  function getPerfStats() {
    return {
      backend: runtimeBackend,
      fps: perfStats.fps,
      frameMs: perfStats.frameMs,
      resolutionScale: perfStats.resolutionScale,
    };
  }

  function ensureHost() {
    if (hostEl && document.contains(hostEl)) return hostEl;
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();
    const el = document.createElement("div");
    el.id = HOST_ID;
    el.setAttribute("aria-hidden", "true");
    el.style.display = "block";
    el.style.visibility = "visible";
    dimEl = document.createElement("div");
    dimEl.id = DIM_ID;
    el.appendChild(dimEl);
    document.body.prepend(el);
    hostEl = el;
    return el;
  }

  function computeCanvasSize() {
    const tier = TIERS[config.tier] || TIERS.balanced;
    const dpr = Math.min(window.devicePixelRatio || 1, tier.dpr);
    cachedViewportW = window.innerWidth || 1;
    cachedViewportH = window.innerHeight || 1;
    const w = Math.max(64, Math.floor(cachedViewportW * tier.scale * dpr));
    const h = Math.max(64, Math.floor(cachedViewportH * tier.scale * dpr));
    return { w, h, scale: tier.scale };
  }

  function cancelPointerRaf() {
    if (pointerRafId) {
      cancelAnimationFrame(pointerRafId);
      pointerRafId = 0;
    }
    hasPendingMouse = false;
  }

  function applyWallpaperParallax() {
    if (!mediaEl) return;
    const opt = getOption(config.id);
    if (opt.shader !== "wallpaper") return;
    const strength = getPointerStrength();
    if (strength <= 0) {
      mediaEl.style.transform = "";
      return;
    }
    const dx = (0.5 - targetMouseX) * (18 * strength);
    const dy = (0.5 - targetMouseY) * (12 * strength);
    mediaEl.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(1.04)`;
  }

  function flushPointer() {
    pointerRafId = 0;
    if (!hasPendingMouse) return;
    hasPendingMouse = false;
    if (config.id === "none" || config.pointerMode === "off" || isPaused()) return;
    if (
      Math.abs(pendingMouseX - targetMouseX) < 1e-4 &&
      Math.abs(pendingMouseY - targetMouseY) < 1e-4
    ) {
      return;
    }
    targetMouseX = pendingMouseX;
    targetMouseY = pendingMouseY;
    const opt = getOption(config.id);
    if (opt.shader === "wallpaper") {
      applyWallpaperParallax();
      return;
    }
    if (offscreenActive && worker) {
      worker.postMessage({ type: "pointer", x: targetMouseX, y: targetMouseY });
    }
  }

  function onPointerMove(ev) {
    if (config.id === "none" || config.pointerMode === "off") return;
    if (!windowFocused && !document.hidden) {
      windowFocused = true;
      windowVisible = true;
      syncLoopState();
    }
    if (isPaused()) return;
    const vw = Math.max(1, cachedViewportW || window.innerWidth || 1);
    const vh = Math.max(1, cachedViewportH || window.innerHeight || 1);
    pendingMouseX = clamp(ev.clientX / vw, 0, 1);
    pendingMouseY = clamp(ev.clientY / vh, 0, 1);
    hasPendingMouse = true;
    if (!pointerRafId) {
      pointerRafId = requestAnimationFrame(flushPointer);
    }
  }

  function syncPointerListener() {
    const shouldAttach = modEnabled && config.id !== "none" && config.pointerMode !== "off";
    if (shouldAttach && !pointerListenerAttached) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      pointerListenerAttached = true;
    } else if (!shouldAttach && pointerListenerAttached) {
      window.removeEventListener("pointermove", onPointerMove);
      pointerListenerAttached = false;
      cancelPointerRaf();
    }
    if (config.pointerMode === "off") {
      cancelPointerRaf();
      mouseX = 0.5;
      mouseY = 0.5;
      targetMouseX = 0.5;
      targetMouseY = 0.5;
      applyWallpaperParallax();
    }
  }

  function clearWorkerReadyTimer() {
    if (workerReadyTimer) {
      clearTimeout(workerReadyTimer);
      workerReadyTimer = null;
    }
  }

  function cancelPendingMediaLoad() {
    if (typeof pendingMediaCancel === "function") {
      const fn = pendingMediaCancel;
      pendingMediaCancel = null;
      try {
        fn();
      } catch {}
    }
  }

  function cancelPendingWorker() {
    clearWorkerReadyTimer();
    if (pendingWorker) {
      try {
        pendingWorker.postMessage({ type: "dispose" });
      } catch {}
      try {
        pendingWorker.terminate();
      } catch {}
      pendingWorker = null;
    }
    if (pendingWorkerBlobUrl) {
      try {
        URL.revokeObjectURL(pendingWorkerBlobUrl);
      } catch {}
      pendingWorkerBlobUrl = null;
    }
    if (pendingCanvasEl) {
      try {
        pendingCanvasEl.remove();
      } catch {}
      pendingCanvasEl = null;
    }
    pendingWorkerMode = null;
    pendingWorkerGen = 0;
  }

  function disposeVideoElement(el) {
    if (!el || el.tagName !== "VIDEO") return;
    try {
      el.pause();
      el.removeAttribute("src");
      el.load();
    } catch {}
  }

  function pruneExtraLayers(host, keepEl) {
    if (!host || typeof host.querySelectorAll !== "function") return;
    const layers = host.querySelectorAll(".agy-fx-bg-canvas, .agy-fx-bg-image, .agy-fx-bg-video");
    for (const el of layers) {
      if (el === keepEl || el === pendingCanvasEl) continue;
      disposeVideoElement(el);
      try {
        el.remove();
      } catch {}
    }
  }

  function updateHostFallbackColor(host) {
    if (!host) return;
    const pal = getCurrentPalette();
    const bg = pal.bg || [0.031, 0.031, 0.039];
    const cssColor = `rgb(${Math.round(bg[0] * 255)}, ${Math.round(bg[1] * 255)}, ${Math.round(bg[2] * 255)})`;
    host.style.setProperty("--agy-bg-fallback", cssColor);
    host.style.backgroundColor = cssColor;
  }

  function insertLayerBehindDim(host, el) {
    if (!host || !el) return;
    if (dimEl && dimEl.parentElement === host && typeof host.insertBefore === "function") {
      host.insertBefore(el, dimEl);
    } else {
      host.prepend(el);
    }
  }

  function terminateWorker() {
    clearWorkerReadyTimer();
    if (worker) {
      try {
        worker.postMessage({ type: "dispose" });
      } catch {}
      try {
        worker.terminate();
      } catch {}
      worker = null;
    }
    if (workerBlobUrl) {
      try {
        URL.revokeObjectURL(workerBlobUrl);
      } catch {}
      workerBlobUrl = null;
    }
    workerReady = false;
    workerMode = null;
    offscreenActive = false;
    lastWorkerW = 0;
    lastWorkerH = 0;
    lastWorkerScale = 0;
    lastWorkerConfigKey = "";
  }

  function destroyRenderersExcept(keepEl = null) {
    stopLoop();
    cancelPointerRaf();
    terminateWorker();
    if (gl) {
      try {
        if (glProgram) gl.deleteProgram(glProgram);
        if (glQuadBuf) gl.deleteBuffer(glQuadBuf);
      } catch {}
    }
    gl = null;
    glProgram = null;
    glActiveShaderId = null;
    glQuadBuf = null;
    glUniforms = null;
    ctx2d = null;
    fallback2D = false;
    runtimeBackend = "none";
    perfStats = { backend: "none", fps: 0, frameMs: 0, resolutionScale: (TIERS[config.tier] || TIERS.balanced).scale };
    if (canvasEl && canvasEl !== keepEl) {
      try {
        canvasEl.remove();
      } catch {}
      canvasEl = null;
    }
    if (mediaEl && mediaEl !== keepEl) {
      disposeVideoElement(mediaEl);
      try {
        mediaEl.remove();
      } catch {}
      mediaEl = null;
    }
    if (hostEl) {
      pruneExtraLayers(hostEl, keepEl);
    }
  }

  function destroyRenderers() {
    cancelPendingMediaLoad();
    cancelPendingWorker();
    destroyRenderersExcept(null);
  }

  function compileShader(context, type, src) {
    const sh = context.createShader(type);
    context.shaderSource(sh, src);
    context.compileShader(sh);
    if (!context.getShaderParameter(sh, context.COMPILE_STATUS)) {
      context.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function ensureWebGLProgram(shaderKey) {
    if (!canvasEl) return false;
    if (!gl) {
      const glOpts = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance",
      };
      gl = canvasEl.getContext("webgl2", glOpts);
      if (gl) {
        runtimeBackend = "webgl2-main";
      } else {
        gl = canvasEl.getContext("webgl", glOpts) || null;
        if (!gl) {
          try {
            gl = canvasEl.getContext("experimental-webgl", glOpts) || null;
          } catch {}
        }
        if (gl) runtimeBackend = "webgl-main";
      }
      if (!gl) return false;
      try {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        const rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
        if (/swiftshader|llvmpipe|software|mesa offscreen/i.test(rendererStr)) {
          adaptiveScale = Math.min(adaptiveScale, 0.45);
          maxFps = maxFps > 0 ? Math.min(maxFps, 15) : 15;
          applyEffectiveCanvasSize();
        }
      } catch {}
      glQuadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    }
    if (glActiveShaderId === shaderKey && glProgram) return true;
    if (glProgram) {
      gl.deleteProgram(glProgram);
      glProgram = null;
      glUniforms = null;
    }
    const fragSrc = SHADERS[shaderKey];
    if (!fragSrc) return false;
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return false;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return false;
    }
    glProgram = prog;
    glActiveShaderId = shaderKey;
    glUniforms = {
      aPos: gl.getAttribLocation(prog, "a_pos"),
      uRes: gl.getUniformLocation(prog, "u_res"),
      uTime: gl.getUniformLocation(prog, "u_time"),
      uMouse: gl.getUniformLocation(prog, "u_mouse"),
      uPointerStrength: gl.getUniformLocation(prog, "u_pointer_strength"),
      uC1: gl.getUniformLocation(prog, "u_c1"),
      uC2: gl.getUniformLocation(prog, "u_c2"),
      uC3: gl.getUniformLocation(prog, "u_c3"),
      uBg: gl.getUniformLocation(prog, "u_bg"),
      uRibbon: gl.getUniformLocation(prog, "u_ribbon"),
      uParam: gl.getUniformLocation(prog, "u_param"),
    };
    gl.useProgram(glProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
    if (glUniforms.aPos >= 0) {
      gl.enableVertexAttribArray(glUniforms.aPos);
      gl.vertexAttribPointer(glUniforms.aPos, 2, gl.FLOAT, false, 0, 0);
    }
    return true;
  }

  function resizeCanvas() {
    if (!canvasEl) return;
    const { w, h, scale } = computeCanvasSize();
    perfStats.resolutionScale = scale;
    if (offscreenActive && worker) {
      if (w === lastWorkerW && h === lastWorkerH && scale === lastWorkerScale) {
        return;
      }
      lastWorkerW = w;
      lastWorkerH = h;
      lastWorkerScale = scale;
      worker.postMessage({ type: "resize", width: w, height: h, baseScale: scale });
      return;
    }
    if (canvasEl.width !== w || canvasEl.height !== h) {
      canvasEl.width = w;
      canvasEl.height = h;
    }
    if (gl) gl.viewport(0, 0, w, h);
  }

  function initCanvas2D(shaderKey) {
    if (shaderKey === "2d-snow") {
      snowFlakes = Array.from({ length: 110 }, () => ({
        x: Math.random(),
        y: Math.random(),
        z: 0.35 + Math.random() * 0.65,
        vx: (Math.random() - 0.5) * 0.02,
      }));
    } else if (shaderKey === "2d-antigravity") {
      antiParticles = Array.from({ length: 90 }, (_, i) => ({
        ang: (i / 90) * Math.PI * 2,
        rad: 0.14 + Math.random() * 0.34,
        spd: 0.25 + Math.random() * 0.45,
        size: 1.5 + Math.random() * 2.5,
      }));
    }
  }

  function renderCanvas2D(dt, shaderKey) {
    if (!ctx2d || !canvasEl) return;
    getCurrentPalette();
    const w = canvasEl.width;
    const h = canvasEl.height;
    const strength = getPointerStrength();
    ctx2d.fillStyle = cachedPaletteCss.bg;
    ctx2d.fillRect(0, 0, w, h);

    if (shaderKey === "2d-snow") {
      ctx2d.fillStyle = cachedPaletteCss.main85;
      for (let i = 0; i < snowFlakes.length; i++) {
        const f = snowFlakes[i];
        f.y += dt * (0.045 + f.z * 0.085);
        f.x += dt * (f.vx + Math.sin(simTimeSec + f.z * 8) * 0.012);
        if (strength > 0) {
          const dx = f.x - mouseX;
          const dy = f.y - mouseY;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.012 && d2 > 0.00001) f.x += (dx / Math.sqrt(d2)) * dt * 0.22 * strength;
        }
        if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
        if (f.x < 0) f.x += 1;
        if (f.x > 1) f.x -= 1;
        const sz = Math.max(2, f.z * 4.5);
        ctx2d.fillRect(f.x * w, f.y * h, sz, sz);
      }
    } else if (shaderKey === "2d-antigravity") {
      const follow = Math.min(1, strength);
      const cx = (0.5 + (mouseX - 0.5) * follow) * w;
      const cy = (0.5 + (mouseY - 0.5) * follow) * h;
      const minDim = Math.min(w, h);
      ctx2d.fillStyle = cachedPaletteCss.main85;
      ctx2d.beginPath();
      for (let i = 0; i < antiParticles.length; i++) {
        const p = antiParticles[i];
        p.ang += dt * p.spd;
        if (p.size > 2.8) continue;
        const r = p.rad * minDim * (0.85 + 0.15 * Math.sin(simTimeSec * 1.4 + p.ang * 3));
        const px = cx + Math.cos(p.ang) * r;
        const py = cy + Math.sin(p.ang) * r;
        ctx2d.moveTo(px + p.size, py);
        ctx2d.arc(px, py, p.size, 0, Math.PI * 2);
      }
      ctx2d.fill();

      ctx2d.fillStyle = cachedPaletteCss.warm85;
      ctx2d.beginPath();
      for (let i = 0; i < antiParticles.length; i++) {
        const p = antiParticles[i];
        if (p.size <= 2.8) continue;
        const r = p.rad * minDim * (0.85 + 0.15 * Math.sin(simTimeSec * 1.4 + p.ang * 3));
        const px = cx + Math.cos(p.ang) * r;
        const py = cy + Math.sin(p.ang) * r;
        ctx2d.moveTo(px + p.size, py);
        ctx2d.arc(px, py, p.size, 0, Math.PI * 2);
      }
      ctx2d.fill();
    } else if (shaderKey === "2d-dots") {
      const step = Math.max(18, Math.round(Math.min(w, h) / 26));
      const mx = mouseX * w;
      const my = mouseY * h;
      const invDecay = 1 / (step * 4.2);
      const warmPts = [];
      ctx2d.fillStyle = cachedPaletteCss.main45;
      ctx2d.beginPath();
      for (let y = step / 2; y < h; y += step) {
        for (let x = step / 2; x < w; x += step) {
          let pull = 0;
          let ox = x;
          let oy = y;
          if (strength > 0) {
            const dx = x - mx;
            const dy = y - my;
            const dist = Math.sqrt(dx * dx + dy * dy);
            pull = Math.exp(-dist * invDecay) * strength;
            ox = x + (dx / (dist + 1)) * pull * step * 0.55;
            oy = y + (dy / (dist + 1)) * pull * step * 0.55;
          }
          const r = Math.max(1, 1.6 + pull * 3.0 + 0.5 * Math.sin(simTimeSec * 2.0 + (x + y) * 0.01));
          if (pull > 0.25) {
            warmPts.push(ox, oy, r);
          } else {
            ctx2d.moveTo(ox + r, oy);
            ctx2d.arc(ox, oy, r, 0, Math.PI * 2);
          }
        }
      }
      ctx2d.fill();
      if (warmPts.length > 0) {
        ctx2d.fillStyle = cachedPaletteCss.warm85;
        ctx2d.beginPath();
        for (let i = 0; i < warmPts.length; i += 3) {
          const ox = warmPts[i];
          const oy = warmPts[i + 1];
          const r = warmPts[i + 2];
          ctx2d.moveTo(ox + r, oy);
          ctx2d.arc(ox, oy, r, 0, Math.PI * 2);
        }
        ctx2d.fill();
      }
    }
  }

  function renderCanvas2DFallback(opt) {
    if (!ctx2d || !canvasEl) return;
    getCurrentPalette();
    const w = canvasEl.width;
    const h = canvasEl.height;
    const strength = getPointerStrength();
    const param = Array.isArray(opt?.p) ? opt.p : [1.0, 0.24, 1.0];
    const t = simTimeSec * (param[1] || 0.24) * 1.8;
    const mx = (mouseX - 0.5) * strength;
    const my = (mouseY - 0.5) * strength;

    ctx2d.fillStyle = cachedPaletteCss.bg;
    ctx2d.fillRect(0, 0, w, h);

    const x1 = w * (0.3 + 0.22 * Math.sin(t * 0.9) + mx * 0.18);
    const y1 = h * (0.32 + 0.2 * Math.cos(t * 0.7) + my * 0.18);
    const g1 = ctx2d.createRadialGradient(x1, y1, 0, x1, y1, Math.max(w, h) * 0.65);
    g1.addColorStop(0, cachedPaletteCss.main72);
    g1.addColorStop(0.55, cachedPaletteCss.cool32);
    g1.addColorStop(1, cachedPaletteCss.bg0);
    ctx2d.fillStyle = g1;
    ctx2d.fillRect(0, 0, w, h);

    const x2 = w * (0.72 + 0.2 * Math.cos(t * 0.8) - mx * 0.15);
    const y2 = h * (0.68 + 0.22 * Math.sin(t * 0.6) - my * 0.15);
    const g2 = ctx2d.createRadialGradient(x2, y2, 0, x2, y2, Math.max(w, h) * 0.6);
    g2.addColorStop(0, cachedPaletteCss.warm68);
    g2.addColorStop(0.5, cachedPaletteCss.main24);
    g2.addColorStop(1, cachedPaletteCss.bg0);
    ctx2d.fillStyle = g2;
    ctx2d.fillRect(0, 0, w, h);
  }

  function renderWebGL(opt) {
    if (!gl || !glProgram || !glUniforms || !canvasEl) return;
    const pal = getCurrentPalette();
    const rib = pal.ribbon || pal.main;
    const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];

    if (glUniforms.uRes) gl.uniform2f(glUniforms.uRes, canvasEl.width, canvasEl.height);
    if (glUniforms.uTime) gl.uniform1f(glUniforms.uTime, simTimeSec);
    if (glUniforms.uMouse) gl.uniform2f(glUniforms.uMouse, mouseX, 1.0 - mouseY);
    if (glUniforms.uPointerStrength) gl.uniform1f(glUniforms.uPointerStrength, getPointerStrength());
    if (glUniforms.uC1) gl.uniform3f(glUniforms.uC1, pal.main[0], pal.main[1], pal.main[2]);
    if (glUniforms.uC2) gl.uniform3f(glUniforms.uC2, pal.warm[0], pal.warm[1], pal.warm[2]);
    if (glUniforms.uC3) gl.uniform3f(glUniforms.uC3, pal.cool[0], pal.cool[1], pal.cool[2]);
    if (glUniforms.uBg) gl.uniform3f(glUniforms.uBg, pal.bg[0], pal.bg[1], pal.bg[2]);
    if (glUniforms.uRibbon) gl.uniform3f(glUniforms.uRibbon, rib[0], rib[1], rib[2]);
    if (glUniforms.uParam) gl.uniform3f(glUniforms.uParam, param[0], param[1], param[2]);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameMs = 0;
    mainPerfWindowStart = 0;
    mainPerfFrames = 0;
  }

  function syncMediaPlayback() {
    if (mediaEl && mediaEl.tagName === "VIDEO") {
      if (isPaused()) {
        try { mediaEl.pause(); } catch {}
      } else {
        try { void mediaEl.play(); } catch {}
      }
    }
  }

  function tick(now) {
    rafId = 0;
    if (isPaused() || offscreenActive) return;
    const tier = TIERS[config.tier] || TIERS.balanced;
    if (tier.maxFps > 0 && lastFrameMs) {
      const minInterval = 1000 / tier.maxFps;
      if (now - lastFrameMs < minInterval - 1.0) {
        rafId = requestAnimationFrame(tick);
        return;
      }
    }
    const frameDeltaMs = lastFrameMs ? Math.max(0.5, now - lastFrameMs) : 8.33;
    const dt = Math.min(0.05, Math.max(0.001, frameDeltaMs / 1000));
    lastFrameMs = now;
    simTimeSec += dt;
    mainEmaFrameMs = mainEmaFrameMs * 0.9 + frameDeltaMs * 0.1;

    const strength = getPointerStrength();
    if (strength > 0) {
      const lerpRate = 4.5 + strength * 4.0;
      const alpha = 1 - Math.exp(-lerpRate * dt);
      mouseX += (targetMouseX - mouseX) * alpha;
      mouseY += (targetMouseY - mouseY) * alpha;
    } else {
      mouseX = 0.5;
      mouseY = 0.5;
    }

    const opt = getOption(config.id);
    if (ctx2d && fallback2D) renderCanvas2DFallback(opt);
    else if (ctx2d) renderCanvas2D(dt, opt.shader);
    else if (gl) renderWebGL(opt);

    mainPerfFrames += 1;
    if (!mainPerfWindowStart) mainPerfWindowStart = now;
    const winElapsed = now - mainPerfWindowStart;
    if (winElapsed >= 500) {
      perfStats = {
        backend: runtimeBackend,
        fps: Math.round((mainPerfFrames * 1000) / winElapsed),
        frameMs: Number(mainEmaFrameMs.toFixed(2)),
        resolutionScale: tier.scale,
      };
      mainPerfFrames = 0;
      mainPerfWindowStart = now;
    }

    rafId = requestAnimationFrame(tick);
  }

  function syncLoopState() {
    syncMediaPlayback();
    const paused = isPaused();
    if (offscreenActive && worker) {
      worker.postMessage({ type: "pause", paused });
      return;
    }
    if (paused) {
      stopLoop();
      return;
    }
    if (!rafId && canvasEl) {
      lastFrameMs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function applyMainThreadRenderer(opt, expectedGen = renderGeneration) {
    if (expectedGen !== renderGeneration || !modEnabled || config.id === "none") return;
    const host = ensureHost();
    const needs2D = opt.shader.startsWith("2d-");

    // Reuse active main-thread 2D fallback canvas when switching between non-2D shaders.
    if (!needs2D && fallback2D && ctx2d && canvasEl && !offscreenActive) {
      resizeCanvas();
      renderCanvas2DFallback(opt);
      perfStats.backend = runtimeBackend;
      pruneExtraLayers(host, canvasEl);
      return;
    }

    const modeChanged = (needs2D && (!ctx2d || fallback2D)) || (!needs2D && !gl && !fallback2D);
    if (!canvasEl || modeChanged || offscreenActive) {
      // Mount and paint the replacement canvas before removing the outgoing layer so
      // transitions never expose a blank frame.
      const nextCanvas = document.createElement("canvas");
      nextCanvas.className = "agy-fx-bg-canvas";
      nextCanvas.style.zIndex = "1";
      insertLayerBehindDim(host, nextCanvas);

      destroyRenderersExcept(nextCanvas);
      canvasEl = nextCanvas;
    }

    resizeCanvas();
    if (needs2D) {
      fallback2D = false;
      ctx2d = canvasEl.getContext("2d", { alpha: false });
      if (!ctx2d) {
        destroyRenderers();
        return;
      }
      runtimeBackend = "2d-main";
      initCanvas2D(opt.shader);
      renderCanvas2D(0.008, opt.shader);
    } else if (ensureWebGLProgram(opt.shader)) {
      fallback2D = false;
      gl.viewport(0, 0, canvasEl.width, canvasEl.height);
      renderWebGL(opt);
    } else {
      // Fall back to animated Canvas2D shader if WebGL is unavailable or software-disabled.
      const fallbackCanvas = document.createElement("canvas");
      fallbackCanvas.className = "agy-fx-bg-canvas";
      fallbackCanvas.style.zIndex = "1";
      insertLayerBehindDim(host, fallbackCanvas);
      destroyRenderersExcept(fallbackCanvas);
      canvasEl = fallbackCanvas;
      resizeCanvas();
      ctx2d = canvasEl.getContext("2d", { alpha: false });
      if (!ctx2d) {
        destroyRenderers();
        return;
      }
      fallback2D = true;
      runtimeBackend = "2d-main";
      renderCanvas2DFallback(opt);
    }
    canvasEl.style.zIndex = "0";
    pruneExtraLayers(host, canvasEl);
    perfStats.backend = runtimeBackend;
  }

  function startWorkerRenderer(opt, opts = {}) {
    const force2DFallback = Boolean(opts.force2DFallback);
    const disableWebGPU = Boolean(opts.disableWebGPU);
    const myGen = Number.isFinite(Number(opts.gen)) ? Number(opts.gen) : ++renderGeneration;
    if (
      workerBlocked ||
      typeof Worker !== "function" ||
      typeof Blob !== "function" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      return false;
    }

    const host = ensureHost();
    cancelPendingWorker();

    const canvas = document.createElement("canvas");
    canvas.className = "agy-fx-bg-canvas";
    if (typeof canvas.transferControlToOffscreen !== "function") {
      return false;
    }

    const { w, h, scale } = computeCanvasSize();
    canvas.width = w;
    canvas.height = h;
    // Keep the outgoing canvas or wallpaper visible underneath while the new worker
    // compiles its shader and renders frame 1, then swap atomically on "ready".
    const hasExistingBackdrop = Boolean(canvasEl || mediaEl);
    if (hasExistingBackdrop) {
      canvas.dataset.agyStaging = "1";
      canvas.style.opacity = "0";
      canvas.style.zIndex = "1";
    } else {
      canvas.style.zIndex = "0";
    }
    insertLayerBehindDim(host, canvas);

    let blobUrl = null;
    let wkr = null;
    try {
      blobUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: "application/javascript" }));
      wkr = new Worker(blobUrl);
    } catch {
      workerBlocked = true;
      if (blobUrl) {
        try { URL.revokeObjectURL(blobUrl); } catch {}
      }
      canvas.remove();
      return false;
    }

    let offscreen = null;
    try {
      offscreen = canvas.transferControlToOffscreen();
    } catch {
      try { wkr.terminate(); } catch {}
      try { URL.revokeObjectURL(blobUrl); } catch {}
      canvas.remove();
      return false;
    }

    const needs2D = opt.shader.startsWith("2d-");
    const tier = TIERS[config.tier] || TIERS.balanced;
    const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];
    const pal = getCurrentPalette();
    const nextWorkerMode = force2DFallback ? "2d-fallback" : needs2D ? "2d" : "gpu";
    const initialBackend = force2DFallback || needs2D ? "2d-worker" : disableWebGPU ? "webgl2-worker" : "webgpu";
    const initialConfigKey = `${opt.id}|${opt.shader}|${config.tier}|${config.pointerMode}|${cachedPaletteKey}`;

    pendingWorker = wkr;
    pendingWorkerBlobUrl = blobUrl;
    pendingCanvasEl = canvas;
    pendingWorkerMode = nextWorkerMode;
    pendingWorkerGen = myGen;
    let localAlive = false;
    let committed = false;

    const commitPendingWorker = (reportedBackend, reportedScale) => {
      if (committed) return;
      if (myGen !== renderGeneration || pendingWorker !== wkr || !modEnabled || config.id === "none") {
        try { wkr.postMessage({ type: "dispose" }); } catch {}
        try { wkr.terminate(); } catch {}
        try { URL.revokeObjectURL(blobUrl); } catch {}
        try { canvas.remove(); } catch {}
        return;
      }
      committed = true;
      pendingWorker = null;
      pendingWorkerBlobUrl = null;
      pendingCanvasEl = null;
      pendingWorkerMode = null;
      pendingWorkerGen = 0;

      delete canvas.dataset.agyStaging;
      canvas.style.opacity = "1";
      canvas.style.zIndex = "0";

      // Synchronously tear down outgoing renderer/layer now that the new worker rendered frame 1.
      destroyRenderersExcept(canvas);

      canvasEl = canvas;
      worker = wkr;
      workerBlobUrl = blobUrl;
      workerReady = true;
      workerMode = nextWorkerMode;
      offscreenActive = true;
      lastWorkerW = w;
      lastWorkerH = h;
      lastWorkerScale = scale;
      lastWorkerConfigKey = initialConfigKey;
      runtimeBackend = typeof reportedBackend === "string" ? reportedBackend : initialBackend;
      perfStats.backend = runtimeBackend;
      perfStats.resolutionScale = Number.isFinite(Number(reportedScale)) ? Number(reportedScale) : scale;
      pruneExtraLayers(host, canvasEl);
      syncLoopState();
      if (config.pointerMode !== "off") {
        try {
          worker.postMessage({ type: "pointer", x: targetMouseX, y: targetMouseY });
        } catch {}
      }
    };

    const isStillRelevant = () =>
      myGen === renderGeneration && (committed ? worker === wkr : pendingWorker === wkr);

    const fallbackFromBlockedWorker = () => {
      if (!isStillRelevant() || localAlive || committed) return;
      workerBlocked = true;
      cancelPendingWorker();
      if (modEnabled && config.id !== "none") {
        const currentOpt = getOption(config.id);
        if (currentOpt.shader !== "wallpaper") {
          applyMainThreadRenderer(currentOpt, myGen);
          syncLoopState();
        }
      }
    };

    wkr.onmessage = (ev) => {
      if (!isStillRelevant()) {
        try { wkr.terminate(); } catch {}
        return;
      }
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "alive") {
        // Worker booted cleanly (not blocked by CSP); arm a secondary GPU-init timeout so
        // a stalled WebGPU/D3D12 adapter on Windows still falls back cleanly instead of hanging.
        clearWorkerReadyTimer();
        localAlive = true;
        workerReadyTimer = setTimeout(() => {
          workerReadyTimer = null;
          if (!isStillRelevant() || committed) return;
          cancelPendingWorker();
          if (!modEnabled || config.id === "none") return;
          const currentOpt = getOption(config.id);
          if (currentOpt.shader === "wallpaper") return;
          if (!disableWebGPU && startWorkerRenderer(currentOpt, { disableWebGPU: true, gen: myGen })) {
            return;
          }
          if (!force2DFallback && startWorkerRenderer(currentOpt, { force2DFallback: true, disableWebGPU: true, gen: myGen })) {
            return;
          }
          applyMainThreadRenderer(currentOpt, myGen);
          syncLoopState();
        }, 4000);
        return;
      }
      if (msg.type === "ready" || msg.type === "status" || msg.type === "backend") {
        clearWorkerReadyTimer();
        localAlive = true;
        if (!committed) {
          commitPendingWorker(msg.backend, msg.resolutionScale);
          return;
        }
        workerReady = true;
        if (typeof msg.backend === "string") {
          runtimeBackend = msg.backend;
          perfStats.backend = msg.backend;
        }
        if (Number.isFinite(Number(msg.resolutionScale))) {
          perfStats.resolutionScale = Number(msg.resolutionScale);
        }
        return;
      }
      if (msg.type === "perf") {
        if (!committed) return;
        if (typeof msg.backend === "string") runtimeBackend = msg.backend;
        perfStats = {
          backend: runtimeBackend,
          fps: Number.isFinite(Number(msg.fps)) ? Number(msg.fps) : perfStats.fps,
          frameMs: Number.isFinite(Number(msg.frameMs)) ? Number(msg.frameMs) : perfStats.frameMs,
          resolutionScale: Number.isFinite(Number(msg.resolutionScale))
            ? Number(msg.resolutionScale)
            : perfStats.resolutionScale,
        };
        return;
      }
      if (msg.type === "need-webgl-canvas" || msg.type === "wgpu-lost") {
        clearWorkerReadyTimer();
        if (!committed) cancelPendingWorker();
        if (!modEnabled || config.id === "none") return;
        const currentOpt = getOption(config.id);
        if (currentOpt.shader === "wallpaper") return;
        if (!disableWebGPU && startWorkerRenderer(currentOpt, { disableWebGPU: true, gen: myGen })) {
          return;
        }
        if (!force2DFallback && startWorkerRenderer(currentOpt, { force2DFallback: true, disableWebGPU: true, gen: myGen })) {
          return;
        }
        applyMainThreadRenderer(currentOpt, myGen);
        syncLoopState();
        return;
      }
      if (msg.type === "need-2d-canvas") {
        clearWorkerReadyTimer();
        if (!committed) cancelPendingWorker();
        if (!modEnabled || config.id === "none") return;
        const currentOpt = getOption(config.id);
        if (currentOpt.shader === "wallpaper") return;
        if (!force2DFallback && startWorkerRenderer(currentOpt, { force2DFallback: true, disableWebGPU: true, gen: myGen })) {
          return;
        }
        applyMainThreadRenderer(currentOpt, myGen);
        syncLoopState();
      }
    };

    wkr.onerror = () => {
      if (!isStillRelevant()) return;
      if (!localAlive && !committed) {
        fallbackFromBlockedWorker();
        return;
      }
      if (!committed) {
        cancelPendingWorker();
      } else {
        terminateWorker();
      }
    };

    try {
      wkr.postMessage(
        {
          type: "init",
          canvas: offscreen,
          width: w,
          height: h,
          baseScale: scale,
          vertSrc: VERT_SRC,
          shaders: SHADERS,
          wgslShaders: WGSL_SHADERS,
          shaderKey: opt.shader,
          param,
          palette: pal,
          maxFps: tier.maxFps,
          pointerStrength: getPointerStrength(),
          paused: isPaused(),
          force2DFallback,
          disableWebGPU,
        },
        [offscreen]
      );
    } catch {
      workerBlocked = true;
      cancelPendingWorker();
      return false;
    }

    // Electron CSP (worker-src 'self') fails blob: workers asynchronously after
    // transferControlToOffscreen() detaches the canvas; fall back if no "alive" arrives.
    clearWorkerReadyTimer();
    workerReadyTimer = setTimeout(() => {
      workerReadyTimer = null;
      fallbackFromBlockedWorker();
    }, 600);

    return true;
  }

  function postWorkerUpdate(opt) {
    if (!offscreenActive || !worker) return;
    const tier = TIERS[config.tier] || TIERS.balanced;
    const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];
    const pal = getCurrentPalette();
    const nextConfigKey = `${opt.id}|${opt.shader}|${config.tier}|${config.pointerMode}|${cachedPaletteKey}`;
    resizeCanvas();
    if (nextConfigKey === lastWorkerConfigKey) return;
    lastWorkerConfigKey = nextConfigKey;
    worker.postMessage({
      type: "update",
      shaderKey: opt.shader,
      param,
      palette: pal,
      maxFps: tier.maxFps,
      baseScale: tier.scale,
      pointerStrength: getPointerStrength(),
    });
  }

  function effectiveDimOpacity() {
    if (config.dimExplicit) return config.dim;
    if (config.bgColor) {
      const [r, g, b] = hexToRgb01(config.bgColor);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > 0.2) return 0;
    }
    if (isLightTheme()) return 0;
    return config.dim;
  }

  function mountWallpaperAtomic(host, url, isVideo, myGen) {
    const commitImage = () => {
      if (myGen !== renderGeneration || !modEnabled || config.id === "none") return;
      const img = document.createElement("div");
      img.className = "agy-fx-bg-image";
      img.dataset.agyMediaUrl = url;
      img.style.backgroundImage = `url("${url.replace(/"/g, '\\"')}")`;
      img.style.zIndex = "1";
      insertLayerBehindDim(host, img);
      destroyRenderersExcept(img);
      img.style.zIndex = "0";
      mediaEl = img;
      runtimeBackend = "wallpaper-image";
      perfStats.backend = runtimeBackend;
      pruneExtraLayers(host, img);
    };

    if (!isVideo) {
      if (typeof Image === "function") {
        let settled = false;
        let cancelled = false;
        const preloader = new Image();
        const finish = () => {
          if (settled || cancelled) return;
          settled = true;
          pendingMediaCancel = null;
          commitImage();
        };
        pendingMediaCancel = () => {
          cancelled = true;
          preloader.onload = null;
          preloader.onerror = null;
        };
        preloader.onload = finish;
        preloader.onerror = finish;
        preloader.src = url;
        if (preloader.complete && preloader.naturalWidth > 0) {
          finish();
        }
      } else {
        commitImage();
      }
      return;
    }

    const vid = document.createElement("video");
    vid.className = "agy-fx-bg-video";
    vid.dataset.agyMediaUrl = url;
    vid.dataset.agyStaging = "1";
    vid.style.opacity = "0";
    vid.style.zIndex = "1";
    vid.src = url;
    vid.autoplay = true;
    vid.loop = true;
    vid.muted = true;
    vid.playsInline = true;
    insertLayerBehindDim(host, vid);

    let settled = false;
    let cancelled = false;
    let readyTimer = null;

    const cleanupListeners = () => {
      if (readyTimer) {
        clearTimeout(readyTimer);
        readyTimer = null;
      }
      vid.removeEventListener?.("loadeddata", commitVideo);
      vid.removeEventListener?.("canplay", commitVideo);
      vid.removeEventListener?.("error", commitVideo);
    };

    const commitVideo = () => {
      if (settled || cancelled) return;
      settled = true;
      cleanupListeners();
      pendingMediaCancel = null;
      if (myGen !== renderGeneration || !modEnabled || config.id === "none") {
        disposeVideoElement(vid);
        try { vid.remove(); } catch {}
        return;
      }
      delete vid.dataset.agyStaging;
      vid.style.opacity = "1";
      destroyRenderersExcept(vid);
      vid.style.zIndex = "0";
      mediaEl = vid;
      runtimeBackend = "wallpaper-video";
      perfStats.backend = runtimeBackend;
      pruneExtraLayers(host, vid);
      syncMediaPlayback();
    };

    pendingMediaCancel = () => {
      cancelled = true;
      cleanupListeners();
      disposeVideoElement(vid);
      try { vid.remove(); } catch {}
    };

    vid.addEventListener?.("loadeddata", commitVideo, { once: true });
    vid.addEventListener?.("canplay", commitVideo, { once: true });
    vid.addEventListener?.("error", commitVideo, { once: true });
    readyTimer = setTimeout(commitVideo, 1500);
    if (Number(vid.readyState) >= 2) {
      commitVideo();
    }
  }

  function applyBackground() {
    const root = document.documentElement;
    syncPointerListener();

    if (!modEnabled || config.id === "none") {
      renderGeneration += 1;
      destroyRenderers();
      if (hostEl) {
        hostEl.remove();
        hostEl = null;
        dimEl = null;
      }
      root.classList.remove("agy-bg-active", "agy-bg-glass");
      root.style.removeProperty("--agy-panel-blur");
      return;
    }

    const host = ensureHost();
    host.style.opacity = String(config.opacity);
    updateHostFallbackColor(host);
    if (dimEl) {
      dimEl.style.opacity = String(effectiveDimOpacity());
    }
    root.classList.add("agy-bg-active");
    root.classList.toggle("agy-bg-glass", Boolean(config.panelGlass));
    root.style.setProperty("--agy-panel-blur", `${config.panelBlur}px`);

    const opt = getOption(config.id);
    if (opt.shader === "wallpaper") {
      cancelPendingWorker();
      if (!config.customMediaUrl) {
        renderGeneration += 1;
        destroyRenderers();
        return;
      }
      const isVideo =
        config.customMediaType === "video" ||
        /\.(mp4|webm|ogg)(\?|#|$)/i.test(config.customMediaUrl) ||
        config.customMediaUrl.startsWith("data:video/");

      // Keep the current wallpaper mounted untouched when only dim/blur/glass/opacity changed.
      const sameWallpaperMounted =
        mediaEl &&
        mediaEl.parentElement === host &&
        mediaEl.dataset?.agyMediaUrl === config.customMediaUrl &&
        ((isVideo && mediaEl.tagName === "VIDEO") || (!isVideo && mediaEl.tagName !== "VIDEO"));
      if (sameWallpaperMounted) {
        cancelPendingMediaLoad();
        pruneExtraLayers(host, mediaEl);
        syncMediaPlayback();
        return;
      }

      const myGen = ++renderGeneration;
      cancelPendingMediaLoad();
      mountWallpaperAtomic(host, config.customMediaUrl, isVideo, myGen);
      return;
    }

    cancelPendingMediaLoad();
    const needs2D = opt.shader.startsWith("2d-");
    const workerCompatible =
      offscreenActive &&
      worker &&
      ((needs2D && workerMode === "2d") || (!needs2D && (workerMode === "gpu" || workerMode === "2d-fallback")));

    if (workerCompatible) {
      cancelPendingWorker();
      postWorkerUpdate(opt);
      syncLoopState();
      return;
    }

    const myGen = ++renderGeneration;
    if (!startWorkerRenderer(opt, { gen: myGen })) {
      applyMainThreadRenderer(opt, myGen);
    }
    syncLoopState();
  }

  function onResize() {
    cachedViewportW = window.innerWidth || 1;
    cachedViewportH = window.innerHeight || 1;
    if (!canvasEl) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      resizeCanvas();
    }, 100);
  }

  function onVisibilityChange() {
    windowVisible = !document.hidden;
    syncLoopState();
  }

  function onCustomVisibility(ev) {
    const detail = ev && ev.detail && typeof ev.detail === "object" ? ev.detail : null;
    if (!detail) return;
    if (typeof detail.minimized === "boolean") windowVisible = !detail.minimized;
    if (typeof detail.visible === "boolean") windowVisible = detail.visible;
    if (typeof detail.focused === "boolean") windowFocused = detail.focused;
    syncLoopState();
  }

  function onFocus() {
    windowFocused = true;
    windowVisible = !document.hidden;
    syncLoopState();
  }

  function onBlur() {
    windowFocused = false;
    syncLoopState();
  }

  function onStorageSync(ev) {
    if (ev.key !== STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue);
      const meta = readStorageMeta();
      if (!shouldAcceptHydration(parsed, { rev: meta.rev, updatedAt: meta.updatedAt })) {
        return;
      }
      const next = sanitizeConfig(parsed);
      if (meta.rev > configRevision) configRevision = meta.rev;
      if (configsEqual(config, next)) return;
      config = next;
      applyBackground();
      for (const cb of listeners) {
        try {
          cb({ ...config });
        } catch {}
      }
    } catch {}
  }

  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("agy-bg:visibility", onCustomVisibility);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  window.addEventListener("storage", onStorageSync);

  let themeObserver = null;
  if (typeof MutationObserver === "function" && document.documentElement) {
    lastIsLight = isLightTheme();
    themeObserver = new MutationObserver(() => {
      const nextIsLight = isLightTheme();
      if (nextIsLight === lastIsLight) return;
      lastIsLight = nextIsLight;
      if (hostEl && modEnabled && config.id !== "none") {
        updateHostFallbackColor(hostEl);
      }
      if (offscreenActive && worker && modEnabled && config.id !== "none") {
        const opt = getOption(config.id);
        if (opt.shader !== "wallpaper") postWorkerUpdate(opt);
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
  }

  let unsubWinVis = null;
  if (typeof window.agyRemoteSyncBridge?.onWindowVisibility === "function") {
    unsubWinVis = window.agyRemoteSyncBridge.onWindowVisibility((state) => {
      if (!state || typeof state !== "object") return;
      if (typeof state.visible === "boolean") windowVisible = state.visible;
      if (typeof state.focused === "boolean") windowFocused = state.focused;
      syncLoopState();
    });
  }

  function configsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (a[k] !== b[k]) return false;
    }
    return true;
  }

  function setModEnabled(enabled) {
    const nextEnabled = enabled !== false;
    window.__agyCustomThemeModEnabled = nextEnabled;
    if (nextEnabled === modEnabled) return modEnabled;
    modEnabled = nextEnabled;
    applyBackground();
    for (const cb of listeners) {
      try {
        cb({ ...config });
      } catch {}
    }
    return modEnabled;
  }

  function syncModState(mods) {
    if (!mods || typeof mods !== "object") return setModEnabled(true);
    return setModEnabled(mods.customTheme !== false);
  }

  function applyConfigUpdate(partial, opts = {}) {
    const isHydration = opts?.persist === false || opts?.source === "hydrate";
    if (isHydration) {
      if (!shouldAcceptHydration(partial, opts)) {
        // Restore authoritative localStorage snapshot if an unpatched caller overwrote it
        // with a stale backend config before calling setConfig(..., { persist: false }).
        writeLocalSnapshot(config, configRevision, lastLocalWriteAt);
        return { ...config };
      }
      const meta = extractIncomingMeta(partial, opts);
      if (meta.rev > configRevision) configRevision = meta.rev;
      const next = sanitizeConfig({ ...config, ...(partial || {}) });
      if (!configsEqual(config, next)) {
        config = next;
        writeLocalSnapshot(config, configRevision, meta.updatedAt || lastLocalWriteAt);
        applyBackground();
        for (const cb of listeners) {
          try {
            cb({ ...config });
          } catch {}
        }
      }
      return { ...config };
    }

    if (opts?.persist !== false && !document.hidden) {
      windowVisible = true;
      windowFocused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
    }
    const next = sanitizeConfig({ ...config, ...(partial || {}) });
    const changed = !configsEqual(config, next);
    if (changed || opts?.touch === true) {
      configRevision += 1;
      lastLocalWriteAt = Date.now();
    }
    if (changed) {
      config = next;
      saveConfig(config);
      applyBackground();
      for (const cb of listeners) {
        try {
          cb({ ...config });
        } catch {}
      }
    }
    return { ...config };
  }

  const SURFACE_DEFS = [
    {
      id: "codeBlock",
      label: "Code Blocks",
      description: "Markdown fenced code blocks (<pre>)",
      selectors: [
        ":is(.prose, .markdown, article, main) pre",
        ":is(.prose, .markdown, article, main) div:has(> pre)",
      ],
    },
    {
      id: "markdown",
      label: "Markdown",
      description: "Assistant prose, blockquotes, and tables",
      selectors: [
        ":is(.prose, .markdown)",
        ":is(.prose, .markdown) blockquote",
        ":is(.prose, .markdown) table",
      ],
    },
    {
      id: "userMessage",
      label: "User Bubbles",
      description: "Your sent message bubbles",
      selectors: [
        '[data-message-author="user"]',
        '[data-testid*="user-message" i]',
        '[class*="user-message" i]',
        '[class*="userMessage" i]',
      ],
    },
    {
      id: "composer",
      label: "Composer",
      description: "Chat input box at the bottom",
      selectors: [
        ".surface-composer-card",
        '[data-agy-role="composer"]',
      ],
    },
    {
      id: "sidebar",
      label: "Sidebar",
      description: "Left navigation and conversation list",
      selectors: [
        "aside",
        "[data-agy-sidebar]",
        ".sidebar",
      ],
    },
    {
      id: "cards",
      label: "Tool & Diff Cards",
      description: "Tool calls, diffs, and review cards",
      selectors: [
        '[data-testid*="tool" i]',
        '[data-testid*="diff" i]',
        '[class*="tool-call" i]',
        '[class*="review-card" i]',
        ".agy-review-card",
      ],
    },
    {
      id: "topBar",
      label: "Top & Tab Bar",
      description: "Window tabstrip and top header",
      selectors: [
        "#agy-tabstrip",
        "header",
        '[data-agy-role="topbar"]',
      ],
    },
    {
      id: "popovers",
      label: "Dialogs & Panes",
      description: "Modals, menus, dropdowns, and side panes",
      selectors: [
        '[role="dialog"]',
        '[role="menu"]',
        '[role="listbox"]',
        "[data-agy-side-pane]",
      ],
    },
  ];

  const SURFACE_MODES = ["inherit", "color", "gradient", "wallpaper", "shader"];
  const SURFACE_STYLE_ID = "agy-surface-styles";
  const SURFACE_STORAGE_KEY = "agy_surface_backgrounds_v1";

  const DEFAULT_SURFACE_ENTRY = {
    mode: "inherit",
    color: "#111118",
    color2: "#2a1236",
    gradientAngle: 135,
    shaderId: "aurora",
    mediaUrl: "",
    mediaType: "image",
    opacity: 0.88,
    blur: 12,
    borderColor: "",
  };

  function normSurfaceHex(val, fallback) {
    const s = String(val || "").trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
    return fallback;
  }

  function hexToRgbaStr(hex, alpha) {
    const [r, g, b] = hexToRgb01(normSurfaceHex(hex, "#111118"));
    const a = Math.max(0, Math.min(1, Number(alpha)));
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Number(a.toFixed(3))})`;
  }

  function normalizeSurfaceEntry(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const rawMode = String(src.mode || "inherit").trim().toLowerCase();
    const mode = SURFACE_MODES.includes(rawMode) ? rawMode : "inherit";
    const color = normSurfaceHex(src.color, DEFAULT_SURFACE_ENTRY.color);
    const color2 = normSurfaceHex(src.color2, DEFAULT_SURFACE_ENTRY.color2);
    const borderRaw = String(src.borderColor || "").trim();
    const borderColor = /^#[0-9a-f]{6}$/i.test(borderRaw) ? borderRaw.toLowerCase() : "";
    const angleNum = Number(src.gradientAngle);
    const gradientAngle = Number.isFinite(angleNum)
      ? Math.max(0, Math.min(360, Math.round(angleNum)))
      : DEFAULT_SURFACE_ENTRY.gradientAngle;
    const rawShader = String(src.shaderId || DEFAULT_SURFACE_ENTRY.shaderId).trim();
    const validShader = OPTIONS.some((o) => o.id === rawShader && o.id !== "none" && o.id !== "custom-wallpaper");
    const shaderId = validShader ? rawShader : DEFAULT_SURFACE_ENTRY.shaderId;
    const mediaUrl = typeof src.mediaUrl === "string" ? src.mediaUrl.trim() : "";
    const mediaType =
      src.mediaType === "video" ||
      /\.(mp4|webm|ogg)(\?|#|$)/i.test(mediaUrl) ||
      mediaUrl.startsWith("data:video/")
        ? "video"
        : "image";
    const opacityNum = Number(src.opacity);
    const opacity = Number.isFinite(opacityNum)
      ? Math.max(0, Math.min(1, Math.round(opacityNum * 100) / 100))
      : DEFAULT_SURFACE_ENTRY.opacity;
    const blurNum = Number(src.blur);
    const blur = Number.isFinite(blurNum)
      ? Math.max(0, Math.min(32, Math.round(blurNum)))
      : DEFAULT_SURFACE_ENTRY.blur;
    return {
      mode,
      color,
      color2,
      gradientAngle,
      shaderId,
      mediaUrl,
      mediaType,
      opacity,
      blur,
      borderColor,
    };
  }

  function normalizeSurfaceConfigMap(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const def of SURFACE_DEFS) {
      out[def.id] = normalizeSurfaceEntry(src[def.id]);
    }
    return out;
  }

  function buildSurfaceCss(surfacesMap) {
    const map = normalizeSurfaceConfigMap(surfacesMap);
    const blocks = [];
    for (const def of SURFACE_DEFS) {
      const entry = map[def.id];
      if (!entry || entry.mode === "inherit") continue;
      const scoped = def.selectors.map((sel) =>
        def.id === "popovers"
          ? `${sel}:not(#agy-appearance-panel)`
          : `${sel}:not(#agy-appearance-panel):not(#agy-appearance-panel *)`
      );
      const selList = scoped.join(",\n");
      const rules = [];
      if (entry.mode === "color") {
        rules.push(`background-color: ${hexToRgbaStr(entry.color, entry.opacity)} !important;`);
        rules.push(`background-image: none !important;`);
      } else if (entry.mode === "gradient") {
        const c1 = hexToRgbaStr(entry.color, entry.opacity);
        const c2 = hexToRgbaStr(entry.color2, entry.opacity);
        rules.push(`background: linear-gradient(${entry.gradientAngle}deg, ${c1}, ${c2}) !important;`);
      } else if (entry.mode === "wallpaper" && entry.mediaType !== "video" && entry.mediaUrl) {
        const dim = Math.max(0, Math.min(0.95, 1 - entry.opacity));
        const escUrl = entry.mediaUrl.replace(/["\\]/g, "\\$&");
        const tint = hexToRgbaStr(entry.color, dim);
        rules.push(`background-image: linear-gradient(${tint}, ${tint}), url("${escUrl}") !important;`);
        rules.push(`background-size: cover !important;`);
        rules.push(`background-position: center !important;`);
        rules.push(`background-repeat: no-repeat !important;`);
      } else if (entry.mode === "shader" || (entry.mode === "wallpaper" && entry.mediaType === "video")) {
        const baseAlpha = Math.min(entry.opacity, 0.35);
        rules.push(`position: relative !important;`);
        rules.push(`isolation: isolate !important;`);
        rules.push(`overflow: hidden !important;`);
        rules.push(`background-color: ${hexToRgbaStr(entry.color, baseAlpha)} !important;`);
      }
      if (entry.blur > 0) {
        rules.push(`backdrop-filter: blur(${entry.blur}px) !important;`);
        rules.push(`-webkit-backdrop-filter: blur(${entry.blur}px) !important;`);
      }
      if (entry.borderColor) {
        rules.push(`border-color: ${entry.borderColor} !important;`);
      }
      if (rules.length > 0) {
        blocks.push(`/* surface:${def.id} (${entry.mode}) */\n${selList} {\n  ${rules.join("\n  ")}\n}`);
      }
      if (entry.mode === "shader" || (entry.mode === "wallpaper" && entry.mediaType === "video")) {
        const childSel = scoped.map((s) => `${s} > :not(.agy-surf-fx-layer)`).join(",\n");
        blocks.push(`${childSel} {\n  position: relative;\n  z-index: 1;\n}`);
      }
    }
    return blocks.join("\n\n");
  }

  function createSurfaceEngine() {
    let surfaceCfg = normalizeSurfaceConfigMap({});
    const surfListeners = new Set();
    let styleTag = null;
    let mutObs = null;
    let io = null;
    let mutTimer = null;
    let rafId = null;
    let lastDrawMs = 0;
    const mountedLayers = new Map(); // element -> { surfaceId, layerEl, canvasEl, videoEl, mode, key }
    const visibleCanvases = new Set();

    // Shared offscreen WebGL blitter (1 context for all surface shaders).
    let offCanvas = null;
    let offGl = null;
    let offQuadBuf = null;
    const glPrograms = new Map();
    const OFF_W = 320;
    const OFF_H = 200;

    try {
      const saved = window.localStorage?.getItem(SURFACE_STORAGE_KEY);
      if (saved) surfaceCfg = normalizeSurfaceConfigMap(JSON.parse(saved));
    } catch {}

    function ensureStyleEl() {
      if (styleTag && styleTag.isConnected) return styleTag;
      if (typeof document === "undefined" || !document.head) return null;
      const existing = document.getElementById(SURFACE_STYLE_ID);
      if (existing) {
        styleTag = existing;
        return styleTag;
      }
      const el = document.createElement("style");
      el.id = SURFACE_STYLE_ID;
      document.head.appendChild(el);
      styleTag = el;
      return styleTag;
    }

    function applyStyleCss() {
      const el = ensureStyleEl();
      if (!el) return;
      el.textContent = buildSurfaceCss(surfaceCfg);
    }

    function ensureOffscreenGl() {
      if (offGl) return offGl;
      if (typeof document === "undefined") return null;
      try {
        offCanvas = document.createElement("canvas");
        offCanvas.width = OFF_W;
        offCanvas.height = OFF_H;
        const gl = offCanvas.getContext("webgl", {
          alpha: false,
          antialias: false,
          preserveDrawingBuffer: true,
        });
        if (!gl) return null;
        offQuadBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, offQuadBuf);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
          gl.STATIC_DRAW
        );
        offGl = gl;
        return gl;
      } catch {
        return null;
      }
    }

    function compileSurfaceProgram(gl, shaderKey) {
      if (glPrograms.has(shaderKey)) return glPrograms.get(shaderKey);
      const fragBody = SHADERS[shaderKey] || SHADERS.aurora;
      if (!fragBody) return null;
      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          gl.deleteShader(s);
          return null;
        }
        return s;
      };
      const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, fragBody);
      if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        glPrograms.set(shaderKey, null);
        return null;
      }
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        glPrograms.set(shaderKey, null);
        return null;
      }
      const entry = {
        prog,
        aPos: gl.getAttribLocation(prog, "a_pos"),
        uRes: gl.getUniformLocation(prog, "u_res"),
        uTime: gl.getUniformLocation(prog, "u_time"),
        uMouse: gl.getUniformLocation(prog, "u_mouse"),
        uPointer: gl.getUniformLocation(prog, "u_pointer_strength"),
        uC1: gl.getUniformLocation(prog, "u_c1"),
        uC2: gl.getUniformLocation(prog, "u_c2"),
        uC3: gl.getUniformLocation(prog, "u_c3"),
        uBg: gl.getUniformLocation(prog, "u_bg"),
        uRibbon: gl.getUniformLocation(prog, "u_ribbon"),
        uParam: gl.getUniformLocation(prog, "u_param"),
      };
      glPrograms.set(shaderKey, entry);
      return entry;
    }

    function renderShaderFrame(nowMs) {
      rafId = null;
      if (typeof document !== "undefined" && document.hidden) return;
      if (visibleCanvases.size === 0) return;
      if (nowMs - lastDrawMs < 33) {
        rafId = requestAnimationFrame(renderShaderFrame);
        return;
      }
      lastDrawMs = nowMs;
      const t = nowMs * 0.001;
      const gl = ensureOffscreenGl();
      const grouped = new Map();
      for (const info of visibleCanvases) {
        const entry = surfaceCfg[info.surfaceId];
        if (!entry || entry.mode !== "shader") continue;
        const opt = getOption(entry.shaderId);
        const key = `${opt.shader}|${entry.color}|${entry.color2}`;
        let list = grouped.get(key);
        if (!list) {
          list = { opt, entry, targets: [] };
          grouped.set(key, list);
        }
        list.targets.push(info);
      }

      for (const group of grouped.values()) {
        const { opt, entry, targets } = group;
        const progInfo = gl && !opt.shader.startsWith("2d-") ? compileSurfaceProgram(gl, opt.shader) : null;
        if (progInfo && gl) {
          const c1 = hexToRgb01(entry.color2);
          const c2 = hexToRgb01(entry.color2);
          const bg = hexToRgb01(entry.color);
          const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];
          gl.viewport(0, 0, OFF_W, OFF_H);
          gl.useProgram(progInfo.prog);
          gl.bindBuffer(gl.ARRAY_BUFFER, offQuadBuf);
          if (progInfo.aPos >= 0) {
            gl.enableVertexAttribArray(progInfo.aPos);
            gl.vertexAttribPointer(progInfo.aPos, 2, gl.FLOAT, false, 0, 0);
          }
          if (progInfo.uRes) gl.uniform2f(progInfo.uRes, OFF_W, OFF_H);
          if (progInfo.uTime) gl.uniform1f(progInfo.uTime, t);
          if (progInfo.uMouse) gl.uniform2f(progInfo.uMouse, 0.5, 0.5);
          if (progInfo.uPointer) gl.uniform1f(progInfo.uPointer, 0.0);
          if (progInfo.uC1) gl.uniform3f(progInfo.uC1, c1[0], c1[1], c1[2]);
          if (progInfo.uC2) gl.uniform3f(progInfo.uC2, c2[0], c2[1], c2[2]);
          if (progInfo.uC3) gl.uniform3f(progInfo.uC3, c2[0], c2[1], c2[2]);
          if (progInfo.uBg) gl.uniform3f(progInfo.uBg, bg[0], bg[1], bg[2]);
          if (progInfo.uRibbon) gl.uniform3f(progInfo.uRibbon, c2[0], c2[1], c2[2]);
          if (progInfo.uParam) gl.uniform3f(progInfo.uParam, param[0], param[1], param[2]);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        for (const info of targets) {
          const cv = info.canvasEl;
          if (!cv || !cv.isConnected) continue;
          const ctx = cv.getContext("2d");
          if (!ctx) continue;
          ctx.clearRect(0, 0, cv.width, cv.height);
          ctx.globalAlpha = Math.max(0, Math.min(1, entry.opacity));
          if (progInfo && offCanvas) {
            ctx.drawImage(offCanvas, 0, 0, cv.width, cv.height);
          } else {
            const ang = (t * 0.4) % (Math.PI * 2);
            const x1 = cv.width * (0.5 + 0.45 * Math.cos(ang));
            const y1 = cv.height * (0.5 + 0.45 * Math.sin(ang));
            const g = ctx.createLinearGradient(0, 0, x1, y1);
            g.addColorStop(0, entry.color);
            g.addColorStop(1, entry.color2);
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, cv.width, cv.height);
          }
          ctx.globalAlpha = 1;
        }
      }

      if (visibleCanvases.size > 0 && !(typeof document !== "undefined" && document.hidden)) {
        rafId = requestAnimationFrame(renderShaderFrame);
      }
    }

    function ensureLoop() {
      if (rafId != null) return;
      if (visibleCanvases.size === 0) return;
      if (typeof document !== "undefined" && document.hidden) return;
      if (typeof requestAnimationFrame !== "function") return;
      rafId = requestAnimationFrame(renderShaderFrame);
    }

    function stopSurfaceLoop() {
      if (rafId != null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = null;
    }

    function unmountLayer(el) {
      const info = mountedLayers.get(el);
      if (!info) return;
      if (info.canvasEl) {
        if (io) {
          try { io.unobserve(info.canvasEl); } catch {}
        }
        visibleCanvases.delete(info);
      }
      if (info.layerEl && info.layerEl.parentElement) {
        info.layerEl.remove();
      }
      mountedLayers.delete(el);
    }

    function syncLayers() {
      if (typeof document === "undefined") return;
      const wanted = new Map();
      let needObserver = false;
      for (const def of SURFACE_DEFS) {
        const entry = surfaceCfg[def.id];
        const needsLayer =
          entry.mode === "shader" ||
          (entry.mode === "wallpaper" && entry.mediaType === "video" && Boolean(entry.mediaUrl));
        if (!needsLayer) continue;
        needObserver = true;
        const nodes = document.querySelectorAll(def.selectors.join(", "));
        for (const el of nodes) {
          if (!(el instanceof HTMLElement)) continue;
          if (el.id === "agy-appearance-panel" || el.closest("#agy-appearance-panel")) continue;
          if (el.classList.contains("agy-surf-fx-layer")) continue;
          wanted.set(el, { def, entry });
        }
      }

      for (const el of Array.from(mountedLayers.keys())) {
        if (!wanted.has(el) || !el.isConnected) {
          unmountLayer(el);
        }
      }

      if (needObserver && !io && typeof IntersectionObserver === "function") {
        io = new IntersectionObserver((entries) => {
          for (const ev of entries) {
            const canvas = ev.target;
            const info = canvas.__agySurfInfo;
            if (!info) continue;
            if (ev.isIntersecting) visibleCanvases.add(info);
            else visibleCanvases.delete(info);
          }
          ensureLoop();
        });
      }

      for (const [el, { def, entry }] of wanted.entries()) {
        const key = `${def.id}|${entry.mode}|${entry.shaderId}|${entry.mediaUrl}|${entry.color}|${entry.color2}`;
        const existing = mountedLayers.get(el);
        if (existing && existing.key === key && existing.layerEl.isConnected) {
          if (existing.videoEl) existing.videoEl.style.opacity = String(entry.opacity);
          continue;
        }
        if (existing) unmountLayer(el);

        const layer = document.createElement("div");
        layer.className = "agy-surf-fx-layer";
        layer.setAttribute("aria-hidden", "true");
        const info = { surfaceId: def.id, layerEl: layer, canvasEl: null, videoEl: null, mode: entry.mode, key };

        if (entry.mode === "shader") {
          const cv = document.createElement("canvas");
          cv.className = "agy-surf-fx-canvas";
          cv.width = OFF_W;
          cv.height = OFF_H;
          cv.__agySurfInfo = info;
          layer.appendChild(cv);
          info.canvasEl = cv;
          el.prepend(layer);
          mountedLayers.set(el, info);
          if (io) {
            try { io.observe(cv); } catch { visibleCanvases.add(info); }
          } else {
            visibleCanvases.add(info);
          }
        } else if (entry.mode === "wallpaper" && entry.mediaType === "video") {
          const vid = document.createElement("video");
          vid.className = "agy-surf-fx-video";
          vid.src = entry.mediaUrl;
          vid.autoplay = true;
          vid.loop = true;
          vid.muted = true;
          vid.playsInline = true;
          vid.style.opacity = String(entry.opacity);
          layer.appendChild(vid);
          info.videoEl = vid;
          el.prepend(layer);
          mountedLayers.set(el, info);
          vid.play?.().catch?.(() => {});
        }
      }

      if (visibleCanvases.size > 0) ensureLoop();
      else stopSurfaceLoop();

      if (needObserver && !mutObs && typeof MutationObserver === "function" && document.body) {
        mutObs = new MutationObserver(() => {
          if (mutTimer) return;
          mutTimer = setTimeout(() => {
            mutTimer = null;
            syncLayers();
          }, 150);
        });
        mutObs.observe(document.body, { childList: true, subtree: true });
      }
    }

    function persistCfg() {
      try {
        window.localStorage?.setItem(SURFACE_STORAGE_KEY, JSON.stringify(surfaceCfg));
      } catch {}
    }

    function emitChange() {
      const snap = normalizeSurfaceConfigMap(surfaceCfg);
      for (const cb of surfListeners) {
        try { cb(snap); } catch {}
      }
    }

    function setAll(nextRaw, opts = {}) {
      surfaceCfg = normalizeSurfaceConfigMap(nextRaw);
      if (opts.persist !== false) persistCfg();
      applyStyleCss();
      syncLayers();
      emitChange();
      return normalizeSurfaceConfigMap(surfaceCfg);
    }

    function setSurface(surfaceId, partial, opts = {}) {
      if (!SURFACE_DEFS.some((d) => d.id === surfaceId)) {
        return normalizeSurfaceConfigMap(surfaceCfg);
      }
      const next = { ...surfaceCfg };
      next[surfaceId] = normalizeSurfaceEntry({ ...surfaceCfg[surfaceId], ...(partial || {}) });
      return setAll(next, opts);
    }

    function resetSurface(surfaceId, opts = {}) {
      return setSurface(surfaceId, { ...DEFAULT_SURFACE_ENTRY }, opts);
    }

    function resetAll(opts = {}) {
      return setAll({}, opts);
    }

    function destroy() {
      stopSurfaceLoop();
      if (mutTimer) {
        clearTimeout(mutTimer);
        mutTimer = null;
      }
      if (mutObs) {
        try { mutObs.disconnect(); } catch {}
        mutObs = null;
      }
      for (const el of Array.from(mountedLayers.keys())) {
        unmountLayer(el);
      }
      if (io) {
        try { io.disconnect(); } catch {}
        io = null;
      }
      if (offGl) {
        for (const p of glPrograms.values()) {
          if (p && p.prog) {
            try { offGl.deleteProgram(p.prog); } catch {}
          }
        }
        glPrograms.clear();
        if (offQuadBuf) {
          try { offGl.deleteBuffer(offQuadBuf); } catch {}
          offQuadBuf = null;
        }
        offGl = null;
      }
      offCanvas = null;
      if (styleTag) {
        styleTag.remove();
        styleTag = null;
      }
    }

    // Apply immediately on boot.
    applyStyleCss();
    if (typeof document !== "undefined") {
      syncLayers();
    }

    return {
      getConfig: () => normalizeSurfaceConfigMap(surfaceCfg),
      setConfig: setAll,
      setSurface,
      resetSurface,
      resetAll,
      hydrateConfig: (raw, opts = {}) => setAll(raw, { ...opts, persist: false }),
      refresh: () => {
        applyStyleCss();
        syncLayers();
      },
      destroy,
      onChange: (cb) => {
        if (typeof cb !== "function") return () => {};
        surfListeners.add(cb);
        return () => surfListeners.delete(cb);
      },
    };
  }

  const surfaceEngine = createSurfaceEngine();

  window.__agyBackgrounds = {
    OPTIONS,
    TIERS,
    POINTER_MODES,
    SURFACE_DEFS,
    normalizeSurfaceEntry,
    normalizeSurfaceConfigMap,
    buildSurfaceCss,
    surfaceEngine,
    getConfig: () => ({ ...config }),
    isPaused,
    pauseFor,
    getRuntimeInfo,
    getPerfStats,
    isModEnabled: () => modEnabled,
    setModEnabled,
    syncModState,
    getRevision: () => configRevision,
    getRenderGeneration: () => renderGeneration,
    getStateMeta: () => ({
      revision: configRevision,
      renderGeneration,
      inFlightSaves,
      lastLocalWriteAt,
      modEnabled,
    }),
    setConfig: (partial, opts = {}) => applyConfigUpdate(partial, opts),
    hydrateConfig: (rawCfg, opts = {}) => {
      if (rawCfg && typeof rawCfg === "object" && Object.prototype.hasOwnProperty.call(rawCfg, "mods")) {
        syncModState(rawCfg.mods);
      }
      const bgPayload =
        rawCfg && typeof rawCfg === "object" && rawCfg.background && typeof rawCfg.background === "object"
          ? rawCfg.background
          : rawCfg;
      if (!bgPayload || typeof bgPayload !== "object") return { ...config };
      return applyConfigUpdate(bgPayload, { ...opts, persist: false, source: "hydrate" });
    },
    onChange: (cb) => {
      if (typeof cb !== "function") return () => {};
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  window.AgyBackgrounds = window.__agyBackgrounds;

  window.__agyBgCleanup = () => {
    renderGeneration += 1;
    stopLoop();
    cancelPointerRaf();
    cancelPendingMediaLoad();
    cancelPendingWorker();
    clearWorkerReadyTimer();
    if (pauseForTimer) {
      clearTimeout(pauseForTimer);
      pauseForTimer = null;
    }
    pauseUntil = 0;
    if (resizeTimer) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (pointerListenerAttached) {
      window.removeEventListener("pointermove", onPointerMove);
      pointerListenerAttached = false;
    }
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("agy-bg:visibility", onCustomVisibility);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("storage", onStorageSync);
    if (reducedMotionMql && onReducedMotionChange) {
      try {
        if (typeof reducedMotionMql.removeEventListener === "function") {
          reducedMotionMql.removeEventListener("change", onReducedMotionChange);
        } else if (typeof reducedMotionMql.removeListener === "function") {
          reducedMotionMql.removeListener(onReducedMotionChange);
        }
      } catch {}
      reducedMotionMql = null;
      onReducedMotionChange = null;
    }
    if (themeObserver) {
      try { themeObserver.disconnect(); } catch {}
      themeObserver = null;
    }
    if (unsubWinVis) {
      try { unsubWinVis(); } catch {}
      unsubWinVis = null;
    }
    destroyRenderers();
    try { surfaceEngine.destroy(); } catch {}
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
      dimEl = null;
    }
  };

  applyBackground();
})();
