(() => {
  if (typeof window.__agyBgCleanup === "function") {
    try {
      window.__agyBgCleanup();
    } catch {}
  }

  const STORAGE_KEY = "agy.customBackground.v1";
  const HOST_ID = "agy-fx-bg-host";
  const DIM_ID = "agy-fx-bg-dim";

  // All 63 Abstract v2 React Bits backgrounds + None + Custom Wallpaper (Image / GIF / Video).
  const OPTIONS = [
    { id: "none", title: "None", description: "Default Antigravity background with zero GPU overhead.", shader: "none" },
    { id: "custom-wallpaper", title: "Custom Wallpaper (Image / GIF / Video)", description: "Upload a local image, GIF, or video, or paste any wallpaper URL.", shader: "wallpaper" },
    { id: "threads", title: "Threads", description: "Abstract homepage flowing threads that fray apart and part around the cursor.", shader: "threads", p: [1.05, 0.6, 1.0] },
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
    { id: "pixel-snow", title: "Pixel Snow", description: "Pixel-art snowflakes drifting down in layers of depth, brushed aside by the cursor.", shader: "2d-snow" },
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
    quality: { label: "Quality", scale: 1.0, dpr: 1.5, maxFps: 60 },
    balanced: { label: "Balanced", scale: 0.75, dpr: 1.25, maxFps: 45 },
    saver: { label: "Saver", scale: 0.5, dpr: 1.0, maxFps: 30 },
  };

  const POINTER_MODES = ["off", "subtle", "normal", "reactive"];
  const POINTER_STRENGTHS = {
    off: 0.0,
    subtle: 0.35,
    normal: 0.75,
    reactive: 1.35,
  };

  const DEFAULT_CONFIG = {
    id: "none",
    tier: "balanced",
    pointerMode: "subtle",
    opacity: 1.0,
    dim: 0.14,
    panelGlass: true,
    panelBlur: 10,
    pauseOnBlur: true,
    accent: "#f4f5f6",
    customMediaUrl: "",
    customMediaType: "image",
  };

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function getOption(id) {
    return OPTIONS.find((o) => o.id === id) || OPTIONS[0];
  }

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const validId = OPTIONS.some((o) => o.id === src.id) ? src.id : DEFAULT_CONFIG.id;
    const validTier = Object.prototype.hasOwnProperty.call(TIERS, src.tier) ? src.tier : DEFAULT_CONFIG.tier;
    const validPointerMode = POINTER_MODES.includes(src.pointerMode) ? src.pointerMode : DEFAULT_CONFIG.pointerMode;
    const opacity = Number.isFinite(Number(src.opacity)) ? clamp(Number(src.opacity), 0.1, 1.0) : DEFAULT_CONFIG.opacity;
    const dim = Number.isFinite(Number(src.dim)) ? clamp(Number(src.dim), 0.0, 0.9) : DEFAULT_CONFIG.dim;
    const panelBlur = Number.isFinite(Number(src.panelBlur)) ? clamp(Number(src.panelBlur), 0, 24) : DEFAULT_CONFIG.panelBlur;
    const accent = typeof src.accent === "string" && /^#[0-9a-fA-F]{3,6}$/.test(src.accent.trim()) ? src.accent.trim() : DEFAULT_CONFIG.accent;
    const customMediaUrl = typeof src.customMediaUrl === "string" ? src.customMediaUrl.trim() : "";
    const customMediaType = src.customMediaType === "video" ? "video" : "image";
    return {
      id: validId,
      tier: validTier,
      pointerMode: validPointerMode,
      opacity,
      dim,
      panelGlass: src.panelGlass !== false,
      panelBlur,
      pauseOnBlur: src.pauseOnBlur !== false,
      accent,
      customMediaUrl,
      customMediaType,
    };
  }

  function loadConfig() {
    try {
      const raw = window.localStorage?.getItem(STORAGE_KEY);
      if (raw) return sanitizeConfig(JSON.parse(raw));
    } catch {}
    return { ...DEFAULT_CONFIG };
  }

  function saveConfig(cfg) {
    try {
      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {}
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

  function computePalette(accentHex, isLight) {
    const [r, g, b] = hexToRgb01(accentHex);
    const [h, s] = rgbToHsl(r, g, b);
    const grey = s < 0.12;
    const bg = isLight ? [0.961, 0.961, 0.957] : [0.031, 0.031, 0.039];
    if (grey) {
      return isLight
        ? {
            main: [0.247, 0.247, 0.275],
            warm: [0.322, 0.322, 0.357],
            cool: [0.443, 0.443, 0.478],
            bg,
          }
        : {
            main: [0.957, 0.961, 0.965],
            warm: [0.831, 0.831, 0.847],
            cool: [0.545, 0.553, 0.580],
            bg,
          };
    }
    const L = isLight ? 0.42 : 0.62;
    const S = clamp(s * 0.85, 0.35, 0.78);
    return {
      main: hslToRgb01(h, S, L),
      warm: hslToRgb01(h + 32, S, L),
      cool: hslToRgb01(h - 32, S * 0.9, L - 0.06),
      bg,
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
    precision mediump float;
    varying vec2 v_uv;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;
    uniform float u_pointer_strength;
    uniform vec3 u_c1;
    uniform vec3 u_c2;
    uniform vec3 u_c3;
    uniform vec3 u_bg;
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
        col = mix(col, u_c1, smoothstep(0.35, 0.9, band * n2 + glow * 0.4));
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
        for (int i = 0; i < 4; i++) {
          q += sin(q.yx * 1.6 + u_time * (u_param.y * 1.7) + float(i)) * 0.35;
        }
        float v = 0.5 + 0.5 * sin(q.x * 3.0 + q.y * 2.4);
        vec3 col = mix(u_bg, u_c3, smoothstep(0.0, 0.55, v));
        col = mix(col, u_c1, smoothstep(0.35, 0.85, v));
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
        vec3 col = mix(u_bg, u_c1, clamp(veil * 0.85, 0.0, 1.0));
        col += u_c2 * pow(clamp(veil, 0.0, 1.0), 3.0) * 0.35;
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
        vec3 col = mix(u_bg, u_c3, f * 0.65);
        col = mix(col, u_c1, f2 * 0.6);
        col += u_c2 * sheen * 0.55 * u_param.z;
        gl_FragColor = vec4(col, 1.0);
      }`,
    plasma: `${FRAG_HEADER}
      void main() {
        vec2 p = (v_uv - 0.5) * (3.5 * u_param.x);
        float t = u_time * u_param.y;
        vec2 pm = (u_mouse - 0.5) * (2.4 * u_pointer_strength);
        float v = sin(p.x + t) + sin(p.y - t * 0.8) + sin((p.x + p.y) * 0.9 + t * 0.6);
        v += sin(length(p - pm) * 2.5 - t * 1.1) * (0.65 + 0.35 * u_pointer_strength);
        v = v * 0.25 + 0.5;
        vec3 col = mix(u_c3, u_c1, smoothstep(0.15, 0.65, v));
        col = mix(col, u_c2, smoothstep(0.6, 0.98, v));
        col = mix(u_bg, col, 0.85);
        gl_FragColor = vec4(col, 1.0);
      }`,
    iridescence: `${FRAG_HEADER}
      void main() {
        vec2 uv = (v_uv - 0.5) * (2.6 * u_param.x) + (u_mouse - 0.5) * (0.65 * u_pointer_strength);
        float t = u_time * u_param.y;
        float a = 0.0;
        float d = 0.0;
        for (int i = 0; i < 4; i++) {
          a += cos(float(i) - d - a * uv.x);
          d += sin(uv.y * float(i + 1) + a + t * 0.4);
        }
        vec3 rainbow = 0.5 + 0.5 * cos(vec3(d, a, d + a) + vec3(0.0, 2.0, 4.0));
        vec3 col = mix(u_bg, mix(rainbow, u_c1, 0.35), 0.72);
        gl_FragColor = vec4(col, 1.0);
      }`,
    "liquid-chrome": `${FRAG_HEADER}
      void main() {
        vec2 p = (v_uv - 0.5) * (2.8 * u_param.x);
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * (2.6 * u_pointer_strength);
        for (int i = 1; i <= 4; i++) {
          float fi = float(i);
          p.x += 0.28 / fi * sin(fi * p.y + t + m.x);
          p.y += 0.28 / fi * cos(fi * p.x - t + m.y);
        }
        float chrome = 0.5 + 0.5 * sin(p.x * 2.5 + p.y * 2.5);
        float spec = pow(chrome, 4.0);
        vec3 col = mix(u_bg, u_c3 * 0.9, chrome * 0.7);
        col += mix(u_c1, vec3(1.0), 0.5) * spec * 0.65;
        gl_FragColor = vec4(col, 1.0);
      }`,
    dither: `${FRAG_HEADER}
      float bayer4(vec2 p) {
        vec2 c = mod(floor(p), 4.0);
        int idx = int(c.y) * 4 + int(c.x);
        if (idx == 0) return 0.0/16.0; if (idx == 1) return 8.0/16.0; if (idx == 2) return 2.0/16.0; if (idx == 3) return 10.0/16.0;
        if (idx == 4) return 12.0/16.0; if (idx == 5) return 4.0/16.0; if (idx == 6) return 14.0/16.0; if (idx == 7) return 6.0/16.0;
        if (idx == 8) return 3.0/16.0; if (idx == 9) return 11.0/16.0; if (idx == 10) return 1.0/16.0; if (idx == 11) return 9.0/16.0;
        if (idx == 12) return 15.0/16.0; if (idx == 13) return 7.0/16.0; if (idx == 14) return 13.0/16.0; return 5.0/16.0;
      }
      void main() {
        vec2 uv = v_uv;
        float w = fbm(uv * (3.0 * u_param.x) + vec2(u_time * u_param.y, -u_time * (u_param.y * 0.6)));
        w += 0.28 * u_pointer_strength * exp(-length(uv - u_mouse) * 4.0);
        float thr = bayer4(gl_FragCoord.xy * 0.5);
        float q = step(thr, clamp(w, 0.0, 1.0));
        vec3 col = mix(u_bg, mix(u_c3, u_c1, uv.x), q * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }`,
    "color-bends": `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        float t = u_time * u_param.y;
        vec2 m = (u_mouse - 0.5) * u_pointer_strength;
        float bend = sin(uv.x * (4.5 * u_param.x) + t + m.x * 1.1) * 0.22 + cos(uv.y * 3.2 - t * 0.7) * 0.18;
        float d = uv.y + bend + m.y * 0.28;
        vec3 col = mix(u_c3, u_c1, smoothstep(0.1, 0.55, d));
        col = mix(col, u_c2, smoothstep(0.5, 0.92, d));
        col = mix(u_bg, col, 0.75);
        gl_FragColor = vec4(col, 1.0);
      }`,
    grainient: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv;
        float t = u_time * u_param.y;
        float n = fbm(uv * (2.2 * u_param.x) + vec2(t, t * 0.6) + (u_mouse - 0.5) * (0.55 * u_pointer_strength));
        vec3 col = mix(u_c3, u_c1, smoothstep(0.2, 0.65, n));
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
        col += mix(u_c3, u_c1, neb) * neb * 0.28;
        for (int layer = 0; layer < 3; layer++) {
          float fl = float(layer + 1);
          vec2 g = (uv + par * fl * 0.35 + vec2(0.0, u_time * (0.04 * u_param.y) * fl)) * (14.0 * fl * u_param.x);
          vec2 id = floor(g);
          vec2 f = fract(g) - 0.5;
          float rnd = hash21(id + fl * 31.7);
          if (rnd > 0.86) {
            float tw = 0.6 + 0.4 * sin(u_time * (2.0 + rnd * 4.0) + rnd * 20.0);
            float star = smoothstep(0.18, 0.0, length(f)) * tw;
            col += mix(u_c1, vec3(1.0), 0.7) * star * (0.9 / fl);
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
        vec3 col = mix(u_bg, u_c1, rays * fade * 0.85);
        col += u_c2 * pow(rays, 3.0) * fade * 0.45;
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
        vec3 col = mix(u_bg, mix(u_c3, u_c1, clamp(pl, 0.0, 1.0)), 0.8) * scan;
        float vig = smoothstep(1.35, 0.45, length(p));
        gl_FragColor = vec4(col * vig, 1.0);
      }`,
    topography: `${FRAG_HEADER}
      void main() {
        vec2 uv = v_uv * (2.4 * u_param.x);
        float h = fbm(uv + vec2(u_time * (u_param.y * 0.35), -u_time * (u_param.y * 0.22)));
        h += 0.32 * u_pointer_strength * exp(-length(v_uv - u_mouse) * 4.0);
        float lines = abs(fract(h * 14.0) - 0.5);
        float contour = smoothstep(0.08, 0.015, lines);
        vec3 col = mix(u_bg, mix(u_c3, u_c1, clamp(h, 0.0, 1.0)), contour * 0.85);
        gl_FragColor = vec4(col, 1.0);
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
        // Rotate into Abstract v2 Threads' 25-degree tilted coordinate frame.
        vec2 centered = (v_uv - 0.5) * vec2(aspect, 1.0);
        float cA = 0.90630779;
        float sA = 0.42261826;
        vec2 rot = vec2(centered.x * cA + centered.y * sA, -centered.x * sA + centered.y * cA);
        vec2 uv = vec2(rot.x / max(aspect, 1.0) + 0.5, rot.y + 0.5);

        vec2 mCent = (u_mouse - 0.5) * vec2(aspect, 1.0);
        vec2 mRot = vec2(mCent.x * cA + mCent.y * sA, -mCent.x * sA + mCent.y * cA);
        vec2 mUv = vec2(mRot.x / max(aspect, 1.0) + 0.5, mRot.y + 0.5);

        float waves = max(0.5, u_param.x);
        float speed = u_param.y;
        float timeScaled = u_time * speed * 0.1 + (u_mouse.x - 0.5) * (0.45 * u_pointer_strength);
        float mouseAmp = 1.0 + (u_mouse.y - 0.5) * (0.25 * u_pointer_strength);

        vec3 accum = vec3(0.0);
        float alphaSum = 0.0;
        const float COUNT = 32.0;

        for (int i = 0; i < 32; i++) {
          float perc = float(i) / COUNT;
          float splitPoint = 0.04 + perc * 0.5;
          float ampNorm = smoothstep(splitPoint, max(0.7, splitPoint + 0.2), uv.x);
          float finalAmp = ampNorm * 0.42 * mouseAmp;
          float xnoise = mix(
            Perlin2D(vec2(timeScaled * 2.5, (uv.x * waves + perc) * 2.5)),
            Perlin2D(vec2(timeScaled * 3.5, (uv.x * waves + timeScaled) * 3.5)) / 1.5,
            clamp(uv.x, 0.0, 1.0) * 0.3
          );
          float y = 0.5 + (perc - 0.5) * 0.38 + xnoise * 0.5 * finalAmp;
          if (u_pointer_strength > 0.01) {
            vec2 delta = vec2(uv.x - mUv.x, y - mUv.y);
            float pull = exp(-dot(delta, delta) / 0.025);
            y += delta.y * pull * 0.16 * u_pointer_strength;
          }
          float blur = smoothstep(splitPoint, splitPoint + 0.05, uv.x) * perc;
          float thickness = mix(0.0042, 0.0012, perc) + 0.0085 * blur;
          float d = abs(uv.y - y);
          float lineCov = 1.0 - smoothstep(0.0, thickness, d);
          float taper = 1.0 - smoothstep(0.0, 1.0, pow(max(perc, 0.0001), 0.3)) * 0.82;
          float cov = lineCov * taper * 0.48 * u_param.z;
          vec3 lineCol = mix(u_c1, u_c2, perc);
          accum += lineCol * cov * (1.0 - alphaSum * 0.65);
          alphaSum = clamp(alphaSum + cov * (1.0 - alphaSum * 0.5), 0.0, 1.0);
        }

        // Subtle Abstract homepage starfield dust specks.
        vec2 starGrid = v_uv * vec2(aspect * 38.0, 38.0);
        vec2 sid = floor(starGrid);
        vec2 sf = fract(starGrid) - 0.5;
        float sr = hash21(sid + 17.3);
        float dust = 0.0;
        if (sr > 0.945) {
          float tw = 0.45 + 0.55 * sin(u_time * (0.9 + sr * 2.0) + sr * 40.0);
          dust = smoothstep(0.14, 0.0, length(sf)) * tw * 0.24;
        }

        vec3 col = mix(u_bg, u_bg + accum, 1.0) + mix(u_c1, u_c2, 0.35) * dust;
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
          float line = smoothstep(0.014, 0.002, abs(uv.y - y));
          col += mix(u_c3, u_c1, fi / 5.0) * line * 0.72;
        }
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
  };

  // Self-contained worker entry point serialized into an inline Blob URL so
  // shader compilation, animation frames, and Canvas2D rendering run off the
  // Electron renderer main thread.
  function workerMain() {
    let canvas = null;
    let gl = null;
    let ctx2d = null;
    let backend = "none";
    let fallback2D = false;
    let glProgram = null;
    let glActiveShaderId = null;
    let glQuadBuf = null;
    let glUniforms = null;
    let vertSrc = "";
    let shaders = {};
    let shaderKey = "none";
    let param = [1.0, 0.24, 1.0];
    let palette = {
      main: [0.66, 0.33, 0.97],
      warm: [0.85, 0.38, 0.72],
      cool: [0.42, 0.42, 0.92],
      bg: [0.04, 0.04, 0.06],
    };
    let maxFps = 45;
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

    const scheduleFrame =
      typeof self.requestAnimationFrame === "function"
        ? (fn) => self.requestAnimationFrame(fn)
        : (fn) => self.setTimeout(() => fn(performance.now()), 16);

    const cancelFrame =
      typeof self.cancelAnimationFrame === "function"
        ? (id) => self.cancelAnimationFrame(id)
        : (id) => self.clearTimeout(id);

    function stopLoop() {
      if (rafId) {
        cancelFrame(rafId);
        rafId = 0;
      }
      lastFrameMs = 0;
    }

    function startLoop() {
      if (paused || rafId || !canvas || backend === "none") return;
      lastFrameMs = 0;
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
      if (glProgram) {
        gl.deleteProgram(glProgram);
        glProgram = null;
        glUniforms = null;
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
      glProgram = prog;
      glActiveShaderId = key;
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
        uParam: gl.getUniformLocation(prog, "u_param"),
      };
      return true;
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

    function toCss(c, a) {
      return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    }

    function renderCanvas2D(dt) {
      if (!ctx2d || !canvas) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.fillStyle = toCss(palette.bg, 1);
      ctx2d.fillRect(0, 0, w, h);

      if (shaderKey === "2d-snow") {
        ctx2d.fillStyle = toCss(palette.main, 0.85);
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
          const sz = Math.max(2, Math.round(f.z * 4.5));
          ctx2d.fillRect(Math.round(f.x * w), Math.round(f.y * h), sz, sz);
        }
      } else if (shaderKey === "2d-antigravity") {
        const follow = Math.min(1, pointerStrength);
        const cx = (0.5 + (mouseX - 0.5) * follow) * w;
        const cy = (0.5 + (mouseY - 0.5) * follow) * h;
        const minDim = Math.min(w, h);
        for (let i = 0; i < antiParticles.length; i++) {
          const p = antiParticles[i];
          p.ang += dt * p.spd;
          const r = p.rad * minDim * (0.85 + 0.15 * Math.sin(simTimeSec * 1.4 + p.ang * 3));
          const px = cx + Math.cos(p.ang) * r;
          const py = cy + Math.sin(p.ang) * r;
          ctx2d.fillStyle = toCss(p.size > 2.8 ? palette.warm : palette.main, 0.85);
          ctx2d.beginPath();
          ctx2d.arc(px, py, p.size, 0, Math.PI * 2);
          ctx2d.fill();
        }
      } else if (shaderKey === "2d-dots") {
        const step = Math.max(18, Math.round(Math.min(w, h) / 26));
        const mx = mouseX * w;
        const my = mouseY * h;
        for (let y = step / 2; y < h; y += step) {
          for (let x = step / 2; x < w; x += step) {
            let pull = 0;
            let ox = x;
            let oy = y;
            if (pointerStrength > 0) {
              const dx = x - mx;
              const dy = y - my;
              const dist = Math.sqrt(dx * dx + dy * dy);
              pull = Math.exp(-dist / (step * 4.2)) * pointerStrength;
              ox = x + (dx / (dist + 1)) * pull * step * 0.55;
              oy = y + (dy / (dist + 1)) * pull * step * 0.55;
            }
            const r = 1.6 + pull * 3.0 + 0.5 * Math.sin(simTimeSec * 2.0 + (x + y) * 0.01);
            ctx2d.fillStyle = toCss(pull > 0.25 ? palette.warm : palette.main, Math.min(1, 0.38 + pull * 0.55));
            ctx2d.beginPath();
            ctx2d.arc(ox, oy, Math.max(1, r), 0, Math.PI * 2);
            ctx2d.fill();
          }
        }
      }
    }

    function renderCanvas2DFallback() {
      if (!ctx2d || !canvas) return;
      const w = canvas.width;
      const h = canvas.height;
      const t = simTimeSec * (param[1] || 0.24) * 1.8;
      const mx = (mouseX - 0.5) * pointerStrength;
      const my = (mouseY - 0.5) * pointerStrength;

      ctx2d.fillStyle = toCss(palette.bg, 1);
      ctx2d.fillRect(0, 0, w, h);

      const x1 = w * (0.3 + 0.22 * Math.sin(t * 0.9) + mx * 0.18);
      const y1 = h * (0.32 + 0.2 * Math.cos(t * 0.7) + my * 0.18);
      const g1 = ctx2d.createRadialGradient(x1, y1, 0, x1, y1, Math.max(w, h) * 0.65);
      g1.addColorStop(0, toCss(palette.main, 0.72));
      g1.addColorStop(0.55, toCss(palette.cool, 0.32));
      g1.addColorStop(1, toCss(palette.bg, 0));
      ctx2d.fillStyle = g1;
      ctx2d.fillRect(0, 0, w, h);

      const x2 = w * (0.72 + 0.2 * Math.cos(t * 0.8) - mx * 0.15);
      const y2 = h * (0.68 + 0.22 * Math.sin(t * 0.6) - my * 0.15);
      const g2 = ctx2d.createRadialGradient(x2, y2, 0, x2, y2, Math.max(w, h) * 0.6);
      g2.addColorStop(0, toCss(palette.warm, 0.68));
      g2.addColorStop(0.5, toCss(palette.main, 0.24));
      g2.addColorStop(1, toCss(palette.bg, 0));
      ctx2d.fillStyle = g2;
      ctx2d.fillRect(0, 0, w, h);
    }

    function renderWebGL() {
      if (!gl || !glProgram || !glUniforms || !canvas) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(glProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
      if (glUniforms.aPos >= 0) {
        gl.enableVertexAttribArray(glUniforms.aPos);
        gl.vertexAttribPointer(glUniforms.aPos, 2, gl.FLOAT, false, 0, 0);
      }
      if (glUniforms.uRes) gl.uniform2f(glUniforms.uRes, canvas.width, canvas.height);
      if (glUniforms.uTime) gl.uniform1f(glUniforms.uTime, simTimeSec);
      if (glUniforms.uMouse) gl.uniform2f(glUniforms.uMouse, mouseX, 1.0 - mouseY);
      if (glUniforms.uPointerStrength) gl.uniform1f(glUniforms.uPointerStrength, pointerStrength);
      if (glUniforms.uC1) gl.uniform3f(glUniforms.uC1, palette.main[0], palette.main[1], palette.main[2]);
      if (glUniforms.uC2) gl.uniform3f(glUniforms.uC2, palette.warm[0], palette.warm[1], palette.warm[2]);
      if (glUniforms.uC3) gl.uniform3f(glUniforms.uC3, palette.cool[0], palette.cool[1], palette.cool[2]);
      if (glUniforms.uBg) gl.uniform3f(glUniforms.uBg, palette.bg[0], palette.bg[1], palette.bg[2]);
      if (glUniforms.uParam) gl.uniform3f(glUniforms.uParam, param[0], param[1], param[2]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function renderFrame(dt) {
      if (ctx2d && fallback2D) renderCanvas2DFallback();
      else if (ctx2d) renderCanvas2D(dt);
      else if (gl) renderWebGL();
    }

    function tick(now) {
      rafId = 0;
      if (paused || !canvas || backend === "none") return;
      const minInterval = maxFps > 0 ? 1000 / maxFps : 0;
      if (lastFrameMs && now - lastFrameMs < minInterval - 1.5) {
        rafId = scheduleFrame(tick);
        return;
      }
      const dt = lastFrameMs ? Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000)) : 0.016;
      lastFrameMs = now;
      simTimeSec += dt;
      if (pointerStrength > 0) {
        const lerpRate = 4.5 + pointerStrength * 4.0;
        const alpha = Math.min(1, dt * lerpRate);
        mouseX += (targetMouseX - mouseX) * alpha;
        mouseY += (targetMouseY - mouseY) * alpha;
      } else {
        mouseX = 0.5;
        mouseY = 0.5;
      }
      renderFrame(dt);
      rafId = scheduleFrame(tick);
    }

    function dispose() {
      stopLoop();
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
      canvas = null;
      backend = "none";
    }

    self.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "init") {
        dispose();
        canvas = msg.canvas || null;
        vertSrc = msg.vertSrc || "";
        shaders = msg.shaders || {};
        shaderKey = msg.shaderKey || "none";
        param = Array.isArray(msg.param) ? msg.param : [1.0, 0.24, 1.0];
        if (msg.palette) palette = msg.palette;
        maxFps = Number(msg.maxFps) || 45;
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
        canvas.width = Math.max(64, Math.floor(msg.width || 64));
        canvas.height = Math.max(64, Math.floor(msg.height || 64));

        const needs2D = shaderKey.startsWith("2d-");
        if (needs2D || msg.force2DFallback) {
          ctx2d = canvas.getContext("2d", { alpha: false });
          if (ctx2d) {
            backend = "2d";
            fallback2D = Boolean(msg.force2DFallback && !needs2D);
            if (needs2D) initCanvas2D(shaderKey);
          }
        } else {
          const glOpts = {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: true,
            powerPreference: "low-power",
          };
          gl = canvas.getContext("webgl2", glOpts);
          if (gl) {
            backend = "webgl2";
          } else {
            gl = canvas.getContext("webgl", glOpts) || canvas.getContext("experimental-webgl", glOpts) || null;
            if (gl) backend = "webgl";
          }
          if (gl) {
            glQuadBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            if (!ensureWebGLProgram(shaderKey)) {
              dispose();
              self.postMessage({ type: "need-2d-canvas" });
              return;
            }
          } else {
            ctx2d = canvas.getContext("2d", { alpha: false });
            if (ctx2d) {
              backend = "2d";
              fallback2D = true;
            }
          }
        }

        renderFrame(0.016);
        self.postMessage({ type: "ready", backend });
        if (!paused) startLoop();
        return;
      }

      if (msg.type === "update") {
        const prevShader = shaderKey;
        if (typeof msg.shaderKey === "string") shaderKey = msg.shaderKey;
        if (Array.isArray(msg.param)) param = msg.param;
        if (msg.palette) palette = msg.palette;
        if (Number.isFinite(Number(msg.maxFps))) maxFps = Number(msg.maxFps);
        if (Number.isFinite(Number(msg.pointerStrength))) {
          pointerStrength = Number(msg.pointerStrength);
          if (pointerStrength <= 0) {
            mouseX = 0.5;
            mouseY = 0.5;
            targetMouseX = 0.5;
            targetMouseY = 0.5;
          }
        }
        if (gl && shaderKey !== glActiveShaderId) {
          if (!ensureWebGLProgram(shaderKey)) {
            dispose();
            self.postMessage({ type: "need-2d-canvas" });
            return;
          }
        } else if (ctx2d && !fallback2D && shaderKey !== prevShader) {
          initCanvas2D(shaderKey);
        }
        renderFrame(0.016);
        self.postMessage({ type: "status", backend });
        return;
      }

      if (msg.type === "resize") {
        if (!canvas) return;
        const w = Math.max(64, Math.floor(msg.width || 64));
        const h = Math.max(64, Math.floor(msg.height || 64));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        if (gl) gl.viewport(0, 0, w, h);
        renderFrame(0.016);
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
  let runtimeBackend = "none";
  const listeners = new Set();

  function getPointerStrength() {
    return Object.prototype.hasOwnProperty.call(POINTER_STRENGTHS, config.pointerMode)
      ? POINTER_STRENGTHS[config.pointerMode]
      : POINTER_STRENGTHS.subtle;
  }

  function isPaused() {
    if (config.id === "none") return true;
    if (!windowVisible || document.hidden) return true;
    if (config.pauseOnBlur && !windowFocused) return true;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return true;
    return false;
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

  function getRuntimeInfo() {
    return {
      offscreenWorker: Boolean(offscreenActive && worker),
      pointerMode: config.pointerMode,
      backend: runtimeBackend,
      paused: isPaused(),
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
    const w = Math.max(64, Math.floor(window.innerWidth * tier.scale * dpr));
    const h = Math.max(64, Math.floor(window.innerHeight * tier.scale * dpr));
    return { w, h };
  }

  function cancelPointerRaf() {
    if (pointerRafId) {
      cancelAnimationFrame(pointerRafId);
      pointerRafId = 0;
    }
    hasPendingMouse = false;
  }

  function flushPointer() {
    pointerRafId = 0;
    if (!hasPendingMouse) return;
    hasPendingMouse = false;
    if (config.id === "none" || config.pointerMode === "off" || isPaused()) return;
    targetMouseX = pendingMouseX;
    targetMouseY = pendingMouseY;
    if (offscreenActive && worker) {
      worker.postMessage({ type: "pointer", x: targetMouseX, y: targetMouseY });
    }
  }

  function onPointerMove(ev) {
    if (config.id === "none" || config.pointerMode === "off" || isPaused()) return;
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    pendingMouseX = clamp(ev.clientX / w, 0, 1);
    pendingMouseY = clamp(ev.clientY / h, 0, 1);
    hasPendingMouse = true;
    if (!pointerRafId) {
      pointerRafId = requestAnimationFrame(flushPointer);
    }
  }

  function syncPointerListener() {
    const opt = getOption(config.id);
    const shouldAttach = config.id !== "none" && opt.shader !== "wallpaper" && config.pointerMode !== "off";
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
    }
  }

  function clearWorkerReadyTimer() {
    if (workerReadyTimer) {
      clearTimeout(workerReadyTimer);
      workerReadyTimer = null;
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
  }

  function destroyRenderers() {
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
    if (canvasEl) {
      canvasEl.remove();
      canvasEl = null;
    }
    if (mediaEl) {
      if (mediaEl.tagName === "VIDEO") {
        try {
          mediaEl.pause();
          mediaEl.removeAttribute("src");
          mediaEl.load();
        } catch {}
      }
      mediaEl.remove();
      mediaEl = null;
    }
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
        preserveDrawingBuffer: true,
        powerPreference: "low-power",
      };
      gl = canvasEl.getContext("webgl2", glOpts);
      if (gl) {
        runtimeBackend = "webgl2";
      } else {
        gl = canvasEl.getContext("webgl", glOpts) || canvasEl.getContext("experimental-webgl", glOpts) || null;
        if (gl) runtimeBackend = "webgl";
      }
      if (!gl) return false;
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
      uParam: gl.getUniformLocation(prog, "u_param"),
    };
    return true;
  }

  function resizeCanvas() {
    if (!canvasEl) return;
    const { w, h } = computeCanvasSize();
    if (offscreenActive && worker) {
      worker.postMessage({ type: "resize", width: w, height: h });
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
    const w = canvasEl.width;
    const h = canvasEl.height;
    const pal = computePalette(config.accent, isLightTheme());
    const strength = getPointerStrength();
    const toCss = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    ctx2d.fillStyle = toCss(pal.bg, 1);
    ctx2d.fillRect(0, 0, w, h);

    if (shaderKey === "2d-snow") {
      ctx2d.fillStyle = toCss(pal.main, 0.85);
      for (const f of snowFlakes) {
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
        const sz = Math.max(2, Math.round(f.z * 4.5));
        ctx2d.fillRect(Math.round(f.x * w), Math.round(f.y * h), sz, sz);
      }
    } else if (shaderKey === "2d-antigravity") {
      const follow = Math.min(1, strength);
      const cx = (0.5 + (mouseX - 0.5) * follow) * w;
      const cy = (0.5 + (mouseY - 0.5) * follow) * h;
      const minDim = Math.min(w, h);
      for (const p of antiParticles) {
        p.ang += dt * p.spd;
        const r = p.rad * minDim * (0.85 + 0.15 * Math.sin(simTimeSec * 1.4 + p.ang * 3));
        const px = cx + Math.cos(p.ang) * r;
        const py = cy + Math.sin(p.ang) * r;
        ctx2d.fillStyle = toCss(p.size > 2.8 ? pal.warm : pal.main, 0.85);
        ctx2d.beginPath();
        ctx2d.arc(px, py, p.size, 0, Math.PI * 2);
        ctx2d.fill();
      }
    } else if (shaderKey === "2d-dots") {
      const step = Math.max(18, Math.round(Math.min(w, h) / 26));
      const mx = mouseX * w;
      const my = mouseY * h;
      for (let y = step / 2; y < h; y += step) {
        for (let x = step / 2; x < w; x += step) {
          let pull = 0;
          let ox = x;
          let oy = y;
          if (strength > 0) {
            const dx = x - mx;
            const dy = y - my;
            const dist = Math.sqrt(dx * dx + dy * dy);
            pull = Math.exp(-dist / (step * 4.2)) * strength;
            ox = x + (dx / (dist + 1)) * pull * step * 0.55;
            oy = y + (dy / (dist + 1)) * pull * step * 0.55;
          }
          const r = 1.6 + pull * 3.0 + 0.5 * Math.sin(simTimeSec * 2.0 + (x + y) * 0.01);
          ctx2d.fillStyle = toCss(pull > 0.25 ? pal.warm : pal.main, Math.min(1, 0.38 + pull * 0.55));
          ctx2d.beginPath();
          ctx2d.arc(ox, oy, Math.max(1, r), 0, Math.PI * 2);
          ctx2d.fill();
        }
      }
    }
  }

  function renderCanvas2DFallback(opt) {
    if (!ctx2d || !canvasEl) return;
    const w = canvasEl.width;
    const h = canvasEl.height;
    const pal = computePalette(config.accent, isLightTheme());
    const strength = getPointerStrength();
    const toCss = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    const param = Array.isArray(opt?.p) ? opt.p : [1.0, 0.24, 1.0];
    const t = simTimeSec * (param[1] || 0.24) * 1.8;
    const mx = (mouseX - 0.5) * strength;
    const my = (mouseY - 0.5) * strength;

    ctx2d.fillStyle = toCss(pal.bg, 1);
    ctx2d.fillRect(0, 0, w, h);

    const x1 = w * (0.3 + 0.22 * Math.sin(t * 0.9) + mx * 0.18);
    const y1 = h * (0.32 + 0.2 * Math.cos(t * 0.7) + my * 0.18);
    const g1 = ctx2d.createRadialGradient(x1, y1, 0, x1, y1, Math.max(w, h) * 0.65);
    g1.addColorStop(0, toCss(pal.main, 0.72));
    g1.addColorStop(0.55, toCss(pal.cool, 0.32));
    g1.addColorStop(1, toCss(pal.bg, 0));
    ctx2d.fillStyle = g1;
    ctx2d.fillRect(0, 0, w, h);

    const x2 = w * (0.72 + 0.2 * Math.cos(t * 0.8) - mx * 0.15);
    const y2 = h * (0.68 + 0.22 * Math.sin(t * 0.6) - my * 0.15);
    const g2 = ctx2d.createRadialGradient(x2, y2, 0, x2, y2, Math.max(w, h) * 0.6);
    g2.addColorStop(0, toCss(pal.warm, 0.68));
    g2.addColorStop(0.5, toCss(pal.main, 0.24));
    g2.addColorStop(1, toCss(pal.bg, 0));
    ctx2d.fillStyle = g2;
    ctx2d.fillRect(0, 0, w, h);
  }

  function renderWebGL(opt) {
    if (!gl || !glProgram || !glUniforms || !canvasEl) return;
    gl.viewport(0, 0, canvasEl.width, canvasEl.height);
    const pal = computePalette(config.accent, isLightTheme());
    const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];
    gl.useProgram(glProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, glQuadBuf);
    if (glUniforms.aPos >= 0) {
      gl.enableVertexAttribArray(glUniforms.aPos);
      gl.vertexAttribPointer(glUniforms.aPos, 2, gl.FLOAT, false, 0, 0);
    }

    if (glUniforms.uRes) gl.uniform2f(glUniforms.uRes, canvasEl.width, canvasEl.height);
    if (glUniforms.uTime) gl.uniform1f(glUniforms.uTime, simTimeSec);
    if (glUniforms.uMouse) gl.uniform2f(glUniforms.uMouse, mouseX, 1.0 - mouseY);
    if (glUniforms.uPointerStrength) gl.uniform1f(glUniforms.uPointerStrength, getPointerStrength());
    if (glUniforms.uC1) gl.uniform3f(glUniforms.uC1, pal.main[0], pal.main[1], pal.main[2]);
    if (glUniforms.uC2) gl.uniform3f(glUniforms.uC2, pal.warm[0], pal.warm[1], pal.warm[2]);
    if (glUniforms.uC3) gl.uniform3f(glUniforms.uC3, pal.cool[0], pal.cool[1], pal.cool[2]);
    if (glUniforms.uBg) gl.uniform3f(glUniforms.uBg, pal.bg[0], pal.bg[1], pal.bg[2]);
    if (glUniforms.uParam) gl.uniform3f(glUniforms.uParam, param[0], param[1], param[2]);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameMs = 0;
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
    const minInterval = tier.maxFps > 0 ? 1000 / tier.maxFps : 0;
    if (lastFrameMs && now - lastFrameMs < minInterval - 1.5) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    const dt = lastFrameMs ? Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000)) : 0.016;
    lastFrameMs = now;
    simTimeSec += dt;
    const strength = getPointerStrength();
    if (strength > 0) {
      const lerpRate = 4.5 + strength * 4.0;
      const alpha = Math.min(1, dt * lerpRate);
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

  function applyMainThreadRenderer(opt) {
    const host = ensureHost();
    const needs2D = opt.shader.startsWith("2d-");
    const modeChanged = (needs2D && (!ctx2d || fallback2D)) || (!needs2D && !gl && !fallback2D);
    if (!canvasEl || modeChanged || offscreenActive) {
      destroyRenderers();
      canvasEl = document.createElement("canvas");
      canvasEl.className = "agy-fx-bg-canvas";
      host.prepend(canvasEl);
    }

    resizeCanvas();
    if (needs2D) {
      fallback2D = false;
      ctx2d = canvasEl.getContext("2d", { alpha: false });
      if (!ctx2d) {
        destroyRenderers();
        return;
      }
      runtimeBackend = "2d";
      initCanvas2D(opt.shader);
      renderCanvas2D(0.016, opt.shader);
    } else if (ensureWebGLProgram(opt.shader)) {
      fallback2D = false;
      renderWebGL(opt);
    } else {
      // Fall back to animated Canvas2D shader if WebGL is unavailable or software-disabled.
      destroyRenderers();
      canvasEl = document.createElement("canvas");
      canvasEl.className = "agy-fx-bg-canvas";
      host.prepend(canvasEl);
      resizeCanvas();
      ctx2d = canvasEl.getContext("2d", { alpha: false });
      if (!ctx2d) {
        destroyRenderers();
        return;
      }
      fallback2D = true;
      runtimeBackend = "2d";
      renderCanvas2DFallback(opt);
    }
  }

  function startWorkerRenderer(opt, force2DFallback = false) {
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
    destroyRenderers();
    const canvas = document.createElement("canvas");
    canvas.className = "agy-fx-bg-canvas";
    if (typeof canvas.transferControlToOffscreen !== "function") {
      return false;
    }

    const { w, h } = computeCanvasSize();
    canvas.width = w;
    canvas.height = h;
    host.prepend(canvas);
    canvasEl = canvas;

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
      canvasEl = null;
      return false;
    }

    let offscreen = null;
    try {
      offscreen = canvas.transferControlToOffscreen();
    } catch {
      try { wkr.terminate(); } catch {}
      try { URL.revokeObjectURL(blobUrl); } catch {}
      canvas.remove();
      canvasEl = null;
      return false;
    }

    const needs2D = opt.shader.startsWith("2d-");
    const tier = TIERS[config.tier] || TIERS.balanced;
    const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];
    const pal = computePalette(config.accent, isLightTheme());

    worker = wkr;
    workerBlobUrl = blobUrl;
    workerReady = false;
    workerMode = force2DFallback ? "2d-fallback" : needs2D ? "2d" : "webgl";
    offscreenActive = true;
    runtimeBackend = force2DFallback || needs2D ? "2d" : "webgl2";

    const fallbackFromBlockedWorker = () => {
      if (worker !== wkr || workerReady) return;
      workerBlocked = true;
      terminateWorker();
      if (canvasEl) {
        canvasEl.remove();
        canvasEl = null;
      }
      if (config.id !== "none") {
        const currentOpt = getOption(config.id);
        if (currentOpt.shader !== "wallpaper") {
          applyMainThreadRenderer(currentOpt);
          syncLoopState();
        }
      }
    };

    wkr.onmessage = (ev) => {
      if (worker !== wkr) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ready" || msg.type === "status" || msg.type === "backend") {
        clearWorkerReadyTimer();
        workerReady = true;
        if (typeof msg.backend === "string") runtimeBackend = msg.backend;
        return;
      }
      if (msg.type === "need-2d-canvas") {
        clearWorkerReadyTimer();
        if (!force2DFallback) {
          const currentOpt = getOption(config.id);
          if (!startWorkerRenderer(currentOpt, true)) {
            applyMainThreadRenderer(currentOpt);
          }
          syncLoopState();
        } else {
          const currentOpt = getOption(config.id);
          applyMainThreadRenderer(currentOpt);
          syncLoopState();
        }
      }
    };

    wkr.onerror = () => {
      if (worker !== wkr) return;
      if (!workerReady) {
        fallbackFromBlockedWorker();
        return;
      }
      terminateWorker();
    };

    try {
      wkr.postMessage(
        {
          type: "init",
          canvas: offscreen,
          width: w,
          height: h,
          vertSrc: VERT_SRC,
          shaders: SHADERS,
          shaderKey: opt.shader,
          param,
          palette: pal,
          maxFps: tier.maxFps,
          pointerStrength: getPointerStrength(),
          paused: isPaused(),
          force2DFallback,
        },
        [offscreen]
      );
    } catch {
      workerBlocked = true;
      terminateWorker();
      canvas.remove();
      canvasEl = null;
      return false;
    }

    // Electron CSP (worker-src 'self') fails blob: workers asynchronously after
    // transferControlToOffscreen() detaches the canvas; fall back if no ready arrives.
    clearWorkerReadyTimer();
    workerReadyTimer = setTimeout(() => {
      workerReadyTimer = null;
      fallbackFromBlockedWorker();
    }, 400);

    return true;
  }

  function postWorkerUpdate(opt) {
    if (!offscreenActive || !worker) return;
    const tier = TIERS[config.tier] || TIERS.balanced;
    const param = Array.isArray(opt.p) ? opt.p : [1.0, 0.24, 1.0];
    const pal = computePalette(config.accent, isLightTheme());
    resizeCanvas();
    worker.postMessage({
      type: "update",
      shaderKey: opt.shader,
      param,
      palette: pal,
      maxFps: tier.maxFps,
      pointerStrength: getPointerStrength(),
    });
  }

  function applyBackground() {
    const root = document.documentElement;
    syncPointerListener();

    if (config.id === "none") {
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
    if (dimEl) {
      dimEl.style.opacity = String(config.dim);
    }
    root.classList.add("agy-bg-active");
    root.classList.toggle("agy-bg-glass", Boolean(config.panelGlass));
    root.style.setProperty("--agy-panel-blur", `${config.panelBlur}px`);

    const opt = getOption(config.id);
    if (opt.shader === "wallpaper") {
      destroyRenderers();
      if (config.customMediaUrl) {
        const isVideo =
          config.customMediaType === "video" ||
          /\.(mp4|webm|ogg)(\?|#|$)/i.test(config.customMediaUrl) ||
          config.customMediaUrl.startsWith("data:video/");
        if (isVideo) {
          const vid = document.createElement("video");
          vid.className = "agy-fx-bg-video";
          vid.src = config.customMediaUrl;
          vid.autoplay = true;
          vid.loop = true;
          vid.muted = true;
          vid.playsInline = true;
          host.prepend(vid);
          mediaEl = vid;
          syncMediaPlayback();
        } else {
          const img = document.createElement("div");
          img.className = "agy-fx-bg-image";
          img.style.backgroundImage = `url("${config.customMediaUrl.replace(/"/g, '\\"')}")`;
          host.prepend(img);
          mediaEl = img;
        }
      }
      return;
    }

    const needs2D = opt.shader.startsWith("2d-");
    const workerCompatible =
      offscreenActive &&
      worker &&
      ((needs2D && workerMode === "2d") || (!needs2D && (workerMode === "webgl" || workerMode === "2d-fallback")));

    if (workerCompatible) {
      postWorkerUpdate(opt);
      syncLoopState();
      return;
    }

    if (!startWorkerRenderer(opt, false)) {
      applyMainThreadRenderer(opt);
    }
    syncLoopState();
  }

  function onResize() {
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
      config = sanitizeConfig(JSON.parse(ev.newValue));
      applyBackground();
      for (const cb of listeners) cb(config);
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
    themeObserver = new MutationObserver(() => {
      if (offscreenActive && worker && config.id !== "none") {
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

  window.__agyBackgrounds = {
    OPTIONS,
    TIERS,
    POINTER_MODES,
    getConfig: () => ({ ...config }),
    isPaused,
    getRuntimeInfo,
    setConfig: (partial) => {
      if (!document.hidden) {
        windowVisible = true;
        windowFocused = true;
      }
      config = sanitizeConfig({ ...config, ...(partial || {}) });
      saveConfig(config);
      applyBackground();
      for (const cb of listeners) {
        try {
          cb({ ...config });
        } catch {}
      }
      return { ...config };
    },
    onChange: (cb) => {
      if (typeof cb !== "function") return () => {};
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  window.AgyBackgrounds = window.__agyBackgrounds;

  window.__agyBgCleanup = () => {
    stopLoop();
    cancelPointerRaf();
    clearWorkerReadyTimer();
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
    if (themeObserver) {
      try { themeObserver.disconnect(); } catch {}
      themeObserver = null;
    }
    if (unsubWinVis) {
      try { unsubWinVis(); } catch {}
      unsubWinVis = null;
    }
    destroyRenderers();
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
      dimEl = null;
    }
  };

  applyBackground();
})();
