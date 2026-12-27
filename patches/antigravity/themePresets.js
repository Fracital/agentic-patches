(() => {
  "use strict";

  const HEX_RE = /^#?([0-9a-f]{6})$/i;

  function normalizeHex(hex, fallback) {
    const m = HEX_RE.exec(String(hex || "").trim());
    return m ? `#${m[1].toLowerCase()}` : fallback;
  }

  function hexToRgb(hex) {
    const clean = normalizeHex(hex, "#000000");
    const v = parseInt(clean.slice(1), 16);
    return {
      r: (v >> 16) & 255,
      g: (v >> 8) & 255,
      b: v & 255,
    };
  }

  function rgbToHex(r, g, b) {
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
    return (
      "#" +
      [clamp(r), clamp(g), clamp(b)]
        .map((c) => c.toString(16).padStart(2, "0"))
        .join("")
    );
  }

  function hexToRgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function mixHex(hexA, hexB, weightA) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const w = Math.max(0, Math.min(1, weightA));
    return rgbToHex(
      a.r * w + b.r * (1 - w),
      a.g * w + b.g * (1 - w),
      a.b * w + b.b * (1 - w)
    );
  }

  function relativeLuminance(hex) {
    const { r, g, b } = hexToRgb(hex);
    const channel = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  }

  function contrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexA);
    const l2 = relativeLuminance(hexB);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function isLightHex(hex) {
    return relativeLuminance(hex) > 0.5;
  }

  function pickLightModeInk(bgHex) {
    const { r, g, b } = hexToRgb(bgHex);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = (max - min) / 255;
    if (chroma < 0.08) return "#141418";
    // Harmonious deep hue-tinted ink (e.g. rich berry/plum on pastel pink) instead of harsh pitch black.
    return rgbToHex(
      Math.round(r * 0.24),
      Math.round(g * 0.14),
      Math.round(b * 0.22)
    );
  }

  function pickContrastFg(bgHex, darkCandidate, lightCandidate) {
    const dark = darkCandidate || "#0a0a0c";
    const light = lightCandidate || "#ffffff";
    return contrastRatio(dark, bgHex) >= contrastRatio(light, bgHex)
      ? dark
      : light;
  }

  function pickAccentFg(accentHex) {
    return relativeLuminance(accentHex) > 0.42 ? "#141418" : "#ffffff";
  }

  // Ensures a foreground color meets minRatio on bgHex by nudging toward targetFg.
  function ensureContrast(fgHex, bgHex, minRatio, targetFg) {
    if (contrastRatio(fgHex, bgHex) >= minRatio) return fgHex;
    const target = targetFg || (isLightHex(bgHex) ? "#0a0a0c" : "#f4f5f6");
    for (let step = 1; step <= 12; step++) {
      const candidate = mixHex(target, fgHex, step / 12);
      if (contrastRatio(candidate, bgHex) >= minRatio) return candidate;
    }
    return target;
  }

  // Ensures an interactive hover/selected surface meets minRatio against fgHex.
  // Saturated mid-luminance themes like Hot Pink (#d9468f) otherwise mix accent+bg
  // into a bright pink hover fill where white text drops below WCAG AA contrast.
  function ensureSurfaceContrast(surfaceHex, fgHex, minRatio, fallbackTarget) {
    if (contrastRatio(fgHex, surfaceHex) >= minRatio) return surfaceHex;
    const fgIsLight = relativeLuminance(fgHex) > 0.5;
    const { r, g, b } = hexToRgb(surfaceHex);
    const target =
      fallbackTarget ||
      (fgIsLight
        ? rgbToHex(Math.round(r * 0.28), Math.round(g * 0.08), Math.round(b * 0.22))
        : "#ffffff");
    for (let step = 1; step <= 16; step++) {
      const candidate = mixHex(target, surfaceHex, step / 16);
      if (contrastRatio(fgHex, candidate) >= minRatio) return candidate;
    }
    if (contrastRatio(fgHex, target) >= minRatio) return target;
    return fgIsLight ? "#140812" : "#ffffff";
  }

  // Compact accent color swatches for recoloring any theme + background shader.
  const ACCENT_SWATCHES = Object.freeze([
    Object.freeze({ name: "Abstract White", hex: "#f4f5f6" }),
    Object.freeze({ name: "Blue", hex: "#5b8cff" }),
    Object.freeze({ name: "Cyan", hex: "#4cc9f0" }),
    Object.freeze({ name: "Violet", hex: "#a855f7" }),
    Object.freeze({ name: "Pink", hex: "#ff2a6d" }),
    Object.freeze({ name: "T-Mobile Magenta", hex: "#e20074" }),
    Object.freeze({ name: "Emerald", hex: "#7bd389" }),
    Object.freeze({ name: "Amber", hex: "#fabd2f" }),
    Object.freeze({ name: "Coral", hex: "#ff7a45" }),
  ]);

  // Quick background swatches for fine-tuning workspace and shader base color.
  const BG_SWATCHES = Object.freeze([
    Object.freeze({ name: "OLED Black", hex: "#000000" }),
    Object.freeze({ name: "Obsidian", hex: "#08080a" }),
    Object.freeze({ name: "Obsidian Plum", hex: "#05000a" }),
    Object.freeze({ name: "Midnight Navy", hex: "#0a1026" }),
    Object.freeze({ name: "Deep Plum", hex: "#1a0e24" }),
    Object.freeze({ name: "Dark Rose", hex: "#2b1020" }),
    Object.freeze({ name: "Hot Pink", hex: "#d9468f" }),
    Object.freeze({ name: "Rose Pink", hex: "#f4a9c8" }),
    Object.freeze({ name: "Blush Pink", hex: "#ffd6e7" }),
    Object.freeze({ name: "Warm Cream", hex: "#f7f1e5" }),
  ]);

  // Quick ribbon / shader foreground swatches.
  const RIBBON_SWATCHES = Object.freeze([
    Object.freeze({ name: "Crisp White", hex: "#ffffff" }),
    Object.freeze({ name: "Soft Pink", hex: "#ff7eb6" }),
    Object.freeze({ name: "Hot Pink", hex: "#ff2a6d" }),
    Object.freeze({ name: "T-Mobile Magenta", hex: "#e20074" }),
    Object.freeze({ name: "Cyan", hex: "#4cc9f0" }),
    Object.freeze({ name: "Violet", hex: "#a855f7" }),
    Object.freeze({ name: "Blue", hex: "#5b8cff" }),
    Object.freeze({ name: "Gold", hex: "#fbbf24" }),
    Object.freeze({ name: "Mint", hex: "#7bd389" }),
  ]);

  // Exact Abstract v2 theme definitions from /home/dev/src/abulxt/main/src/lib/theme.ts
  // plus the Abstract homepage obsidian monochrome theme front-and-center and Antigravity's native Default.
  const ABSTRACT_RAW_PRESETS = [
    {
      name: "abstract",
      label: "Abstract",
      description: "Abstract homepage obsidian and crisp white.",
      background: "#08080a",
      accent: "#f4f5f6",
      fg: "#f4f5f6",
      sidebar: "#0c0c0f",
      card: "#111114",
      secondary: "#18181d",
      muted: "#141418",
      composerBg: "#111114",
      inputBg: "#0d0d10",
      inputFocusBg: "#16161b",
      border: "#26262e",
    },
    {
      name: "oled",
      label: "OLED Black",
      description: "Pure #000000 true black surfaces with crisp white contrast and no grey wash.",
      background: "#000000",
      accent: "#ffffff",
      fg: "#f5f5f5",
      sidebar: "#000000",
      card: "#000000",
      secondary: "#0a0a0a",
      muted: "#000000",
      composerBg: "#000000",
      inputBg: "#000000",
      inputFocusBg: "#050505",
      sidebarActive: "#121212",
      hoverBg: "#121212",
      selectedBg: "#161616",
      border: "#1f1f1f",
    },
    {
      name: "tmobile-card",
      label: "T-Mobile Card",
      description: "Brushed obsidian metal, animated sweeping magenta velvet ribbons, and brushed platinum silver.",
      background: "#05000a",
      accent: "#d6006c",
      fg: "#ececef",
      sidebar: "#09000c",
      card: "#0f0011",
      secondary: "#170013",
      muted: "#120010",
      composerBg: "#0c000e",
      inputBg: "#08000a",
      inputFocusBg: "#150013",
      border: "#260019",
      ribbon: "#7a003f",
      recommendedBg: "tmobile-velvet",
    },
    {
      name: "default",
      label: "Default",
      description: "Native Antigravity theme.",
      native: true,
      background: "#141418",
      accent: "#f4f5f6",
      fg: "#f3f3f7",
    },
    {
      name: "pink",
      label: "Hot Pink",
      description: "Luminous bright pink with crisp white text and hot-pink accents.",
      background: "#d9468f",
      accent: "#ff2e93",
      ribbon: "#ffffff",
      fg: "#ffffff",
      sidebar: "#c2317a",
      sidebarActive: "#85134d",
      hoverBg: "#8e1854",
      selectedBg: "#7a1046",
      card: "#bc2e75",
      secondary: "#a82466",
      muted: "#b22a6e",
      composerBg: "#b82d72",
      inputBg: "#9f1e5f",
      inputFocusBg: "#8d1753",
      border: "#f39bc5",
    },
    {
      name: "dark",
      label: "Dark",
      description: "Black and white.",
      background: "#000000",
      accent: "#ffffff",
      fg: "#f2f2f2",
    },
    {
      name: "light",
      label: "Light",
      description: "Paper white, ink black.",
      background: "#f5f5f4",
      accent: "#111111",
      fg: "#111111",
    },
    {
      name: "blue",
      label: "Blue",
      description: "Deep navy, electric accent.",
      background: "#070b16",
      accent: "#5b8cff",
      fg: "#f2f2f2",
    },
    {
      name: "amoled-blue",
      label: "AMOLED Blue",
      description: "True black, blue accent.",
      background: "#000000",
      accent: "#3b82f6",
      fg: "#f2f2f2",
    },
    {
      name: "slate",
      label: "Slate",
      description: "Cool grey, steel accent.",
      background: "#0f172a",
      accent: "#94a3b8",
      fg: "#e2e8f0",
    },
    {
      name: "midnight",
      label: "Midnight",
      description: "Ink blue, soft white.",
      background: "#0a0f1e",
      accent: "#c7d2fe",
      fg: "#e6e9f5",
    },
    {
      name: "ocean",
      label: "Ocean",
      description: "Deep sea, cyan accent.",
      background: "#06141d",
      accent: "#4cc9f0",
      fg: "#e3f4fb",
    },
    {
      name: "nord",
      label: "Nord",
      description: "Arctic blues.",
      background: "#2e3440",
      accent: "#88c0d0",
      fg: "#eceff4",
    },
    {
      name: "tokyo",
      label: "Tokyo Night",
      description: "Night city blues.",
      background: "#1a1b26",
      accent: "#7aa2f7",
      fg: "#c0caf5",
    },
    {
      name: "onedark",
      label: "One Dark",
      description: "Atom classic.",
      background: "#282c34",
      accent: "#61afef",
      fg: "#abb2bf",
    },
    {
      name: "palenight",
      label: "Palenight",
      description: "Material purple.",
      background: "#292d3e",
      accent: "#c792ea",
      fg: "#a6accd",
    },
    {
      name: "dracula",
      label: "Dracula",
      description: "Purple on charcoal.",
      background: "#282a36",
      accent: "#bd93f9",
      fg: "#f8f8f2",
    },
    {
      name: "mocha",
      label: "Mocha",
      description: "Catppuccin mocha.",
      background: "#1e1e2e",
      accent: "#cba6f7",
      fg: "#cdd6f4",
    },
    {
      name: "kanagawa",
      label: "Kanagawa",
      description: "Wave ink, wisteria.",
      background: "#1f1f28",
      accent: "#957fb8",
      fg: "#dcd7ba",
    },
    {
      name: "everforest",
      label: "Everforest",
      description: "Soft woodland greens.",
      background: "#2d353b",
      accent: "#a7c080",
      fg: "#d3c6aa",
    },
    {
      name: "gruvbox",
      label: "Gruvbox",
      description: "Warm retro.",
      background: "#282828",
      accent: "#fabd2f",
      fg: "#ebdbb2",
    },
    {
      name: "ayu",
      label: "Ayu Mirage",
      description: "Dusk with amber.",
      background: "#1f2430",
      accent: "#ffcc66",
      fg: "#cccac2",
    },
    {
      name: "rosepine",
      label: "Rose Pine",
      description: "Soft rose on pine.",
      background: "#191724",
      accent: "#ebbcba",
      fg: "#e0def4",
    },
    {
      name: "solarized",
      label: "Solarized",
      description: "Classic dark teal.",
      background: "#002b36",
      accent: "#2aa198",
      fg: "#93a1a1",
    },
    {
      name: "monokai",
      label: "Monokai",
      description: "Green on olive.",
      background: "#272822",
      accent: "#a6e22e",
      fg: "#f8f8f2",
    },
    {
      name: "forest",
      label: "Forest",
      description: "Deep green, moss accent.",
      background: "#0b1410",
      accent: "#7bd389",
      fg: "#e3efe6",
    },
    {
      name: "terminal",
      label: "Terminal",
      description: "Phosphor green on black.",
      background: "#000000",
      accent: "#33ff33",
      fg: "#c8ffc8",
    },
    {
      name: "ember",
      label: "Ember",
      description: "Near-black, orange accent.",
      background: "#120c0a",
      accent: "#ff7a45",
      fg: "#f3ece8",
    },
    {
      name: "crimson",
      label: "Crimson",
      description: "Dark wine, red accent.",
      background: "#120508",
      accent: "#e63946",
      fg: "#f7e8ea",
    },
    {
      name: "cyberpunk",
      label: "Cyberpunk",
      description: "Neon pink on void.",
      background: "#0b0b14",
      accent: "#ff2a6d",
      fg: "#e8e8ff",
    },
    {
      name: "synthwave",
      label: "Synthwave",
      description: "Retro violet, hot pink.",
      background: "#241b3a",
      accent: "#ff7edb",
      fg: "#f4ecff",
    },
    {
      name: "coffee",
      label: "Coffee",
      description: "Espresso brown, caramel.",
      background: "#1b1512",
      accent: "#d4a373",
      fg: "#f1e9e2",
    },
    {
      name: "sepia",
      label: "Sepia",
      description: "Warm paper.",
      background: "#f3ead8",
      accent: "#8a5a2b",
      fg: "#2b2118",
    },
    {
      name: "lavender",
      label: "Lavender",
      description: "Light lilac, violet accent.",
      background: "#f3f0fa",
      accent: "#6b4fbb",
      fg: "#221a33",
    },
    {
      name: "mint",
      label: "Mint",
      description: "Light mint, green accent.",
      background: "#eef7f2",
      accent: "#1f8a5b",
      fg: "#10261b",
    },
    {
      name: "peach",
      label: "Peach",
      description: "Light cream, coral accent.",
      background: "#fff4ec",
      accent: "#d9532b",
      fg: "#33201a",
    },
    {
      name: "nordlight",
      label: "Nord Light",
      description: "Snow storm, frost blue.",
      background: "#eceff4",
      accent: "#5e81ac",
      fg: "#2e3440",
    },
    {
      name: "christmas",
      label: "Christmas",
      description: "Pine green, berry red, falling snow.",
      background: "#0c1f17",
      accent: "#e23a3a",
      fg: "#fbf3e4",
    },
    {
      name: "custom",
      label: "Custom",
      description: "Pick your own colours.",
      background: "#0b0b10",
      accent: "#f4f5f6",
      fg: "#f2f2f2",
    },
  ];

  // Derives Abstract v2's surface tokens (matching abulxt main/src/lib/theme.ts)
  // while keeping WCAG AA/AAA text contrast crisp across every surface.
  function derivePresetTokens(raw, overrides) {
    const ov = overrides && typeof overrides === "object" ? overrides : {};
    const bgOverrideRaw = ov.background || ov.bg || ov.bgOverride || "";
    const hasBgOverride = Boolean(bgOverrideRaw && HEX_RE.test(String(bgOverrideRaw).trim()));
    const bg = normalizeHex(bgOverrideRaw || raw.background || raw.bg, "#08080a");
    const accent = normalizeHex(ov.accent || ov.accentOverride || raw.accent, "#f4f5f6");
    const ribbon = normalizeHex(ov.ribbon || ov.ribbonColor || ov.ribbonOverride || raw.ribbon, accent);
    const light = isLightHex(bg);
    const lightInk = pickLightModeInk(bg);
    const baseFg = hasBgOverride && !ov.fg
      ? (light ? lightInk : "#ffffff")
      : normalizeHex(ov.fg || raw.fg, light ? lightInk : "#ffffff");

    // Abstract v2 surface scale: surface = 96% bg + 4% fg, raised = 93% bg + 7% fg, hover = 91% bg + 9% fg.
    const sidebar = raw.sidebar && !hasBgOverride
      ? raw.sidebar
      : light
        ? mixHex(bg, baseFg, 0.95)
        : mixHex(bg, baseFg, 0.96);
    const card = raw.card && !hasBgOverride
      ? raw.card
      : light
        ? mixHex(bg, "#ffffff", 0.35)
        : mixHex(bg, baseFg, 0.93);
    const secondary = raw.secondary && !hasBgOverride
      ? raw.secondary
      : light
        ? mixHex(bg, baseFg, 0.92)
        : mixHex(bg, baseFg, 0.89);
    const muted = raw.muted && !hasBgOverride
      ? raw.muted
      : light
        ? mixHex(bg, baseFg, 0.94)
        : mixHex(bg, baseFg, 0.92);
    const composerBg = raw.composerBg && !hasBgOverride
      ? raw.composerBg
      : light
        ? mixHex(bg, "#ffffff", 0.28)
        : mixHex(bg, baseFg, 0.93);
    const inputBg = raw.inputBg && !hasBgOverride
      ? raw.inputBg
      : light
        ? mixHex(bg, baseFg, 0.96)
        : mixHex(bg, baseFg, 0.95);
    const inputFocusBg = raw.inputFocusBg && !hasBgOverride
      ? raw.inputFocusBg
      : light
        ? "#ffffff"
        : mixHex(bg, baseFg, 0.90);
    const border = raw.border && !hasBgOverride
      ? raw.border
      : light
        ? mixHex(baseFg, bg, 0.18)
        : mixHex(baseFg, bg, 0.15);
    const inputBorder = light ? mixHex(baseFg, bg, 0.24) : mixHex(baseFg, bg, 0.22);
    const composerBorder = light ? mixHex(baseFg, bg, 0.22) : mixHex(baseFg, bg, 0.20);

    // Ensure primary & muted foregrounds stay crisp (AA+ >= 4.7:1) on bg, card, and inputs.
    const contrastTarget = light ? lightInk : "#ffffff";
    const fg = ensureContrast(baseFg, card, light ? 5.5 : 4.5, contrastTarget);
    const rawMuted = mixHex(fg, bg, light ? 0.72 : 0.80);
    const fgMuted = ensureContrast(rawMuted, card, 4.5, fg);
    const placeholder = ensureContrast(mixHex(fg, inputBg, 0.70), inputBg, 4.5, fg);

    // Accent-driven interactive surfaces: subtle tint so monochrome accents stay monochrome
    // and chromatic accents cleanly tint active rows/pills while keeping hover/selected text readable.
    const rawSidebarActive =
      raw.sidebarActive && !hasBgOverride
        ? raw.sidebarActive
        : light
          ? mixHex(accent, bg, 0.14)
          : mixHex(accent, bg, 0.18);
    const sidebarActive = ensureSurfaceContrast(rawSidebarActive, fg, 6.0);
    const rawHoverBg =
      raw.hoverBg && !hasBgOverride
        ? raw.hoverBg
        : light
          ? mixHex(accent, bg, 0.12)
          : mixHex(accent, bg, 0.20);
    const hoverBg = ensureSurfaceContrast(rawHoverBg, fg, 6.0);
    const hoverFg = ensureContrast(fg, hoverBg, 6.0, pickContrastFg(hoverBg, lightInk, "#ffffff"));
    const rawSelectedBg =
      raw.selectedBg && !hasBgOverride
        ? raw.selectedBg
        : sidebarActive;
    const selectedBg = ensureSurfaceContrast(rawSelectedBg, fg, 6.0);
    const selectedFg = ensureContrast(fg, selectedBg, 6.0, pickContrastFg(selectedBg, lightInk, "#ffffff"));
    const accentHover = ensureSurfaceContrast(
      mixHex(accent, bg, light ? 0.16 : 0.24),
      fg,
      5.0
    );
    const linkColor =
      contrastRatio(accent, bg) >= 4.5 && contrastRatio(accent, card) >= 4.5
        ? accent
        : ensureContrast(accent, card, 4.5, fg);
    const newChatBg = ensureSurfaceContrast(
      light ? mixHex(accent, "#ffffff", 0.12) : mixHex(accent, bg, 0.16),
      fg,
      4.5
    );
    const newChatBorder = light ? mixHex(accent, bg, 0.34) : mixHex(accent, bg, 0.34);
    const newChatFg = pickContrastFg(newChatBg, lightInk, "#ffffff");
    const sshPillBg = ensureSurfaceContrast(
      light ? mixHex(accent, bg, 0.12) : mixHex(accent, bg, 0.14),
      fg,
      4.5
    );
    const sshPillBorder = light ? mixHex(accent, bg, 0.30) : mixHex(accent, bg, 0.30);
    const sshPillFg = pickContrastFg(sshPillBg, lightInk, "#ffffff");
    const accentFg = pickAccentFg(accent);

    return {
      name: raw.name,
      label: raw.label,
      description: raw.description || "",
      native: Boolean(raw.native),
      light,
      bg,
      background: bg,
      sidebar,
      sidebarActive,
      hoverBg,
      hoverFg,
      selectedBg,
      selectedFg,
      accentHover,
      linkColor,
      newChatBg,
      newChatBorder,
      newChatFg,
      composerBg,
      composerBorder,
      sshPillBg,
      sshPillBorder,
      sshPillFg,
      inputBg,
      inputFocusBg,
      inputBorder,
      placeholder,
      card,
      secondary,
      muted,
      border,
      fg,
      fgMuted,
      accent,
      accentFg,
      ribbon,
      recommendedBg: raw.recommendedBg || "",
    };
  }

  const THEME_PRESETS = ABSTRACT_RAW_PRESETS.map((raw) =>
    Object.freeze(derivePresetTokens(raw))
  );

  // Backward-compatible aliases for previously saved localStorage names.
  const PRESET_ALIASES = Object.freeze({
    "oled-black": "oled",
    "true-black": "oled",
    "nord-light": "nordlight",
    "tokyo-night": "tokyo",
    catppuccin: "mocha",
    "rose-pine": "rosepine",
  });

  function resolvePreset(nameOrPreset) {
    if (nameOrPreset && typeof nameOrPreset === "object") {
      if (nameOrPreset.name) {
        const canonical = PRESET_ALIASES[nameOrPreset.name] || nameOrPreset.name;
        const found = THEME_PRESETS.find((t) => t.name === canonical);
        if (found) return found;
      }
      return nameOrPreset;
    }
    const key = String(nameOrPreset || "default").trim().toLowerCase();
    const canonical = PRESET_ALIASES[key] || key;
    return THEME_PRESETS.find((t) => t.name === canonical) || THEME_PRESETS[0];
  }

  function deriveCustomTokens(customBg, customAccent, customRibbon) {
    const raw = ABSTRACT_RAW_PRESETS.find((p) => p.name === "custom") || {
      name: "custom",
      label: "Custom",
      background: "#0b0b10",
      accent: "#f4f5f6",
    };
    const bg = normalizeHex(customBg, "#0b0b10");
    const accent = normalizeHex(customAccent, "#f4f5f6");
    const ribbon = normalizeHex(customRibbon, accent);
    const light = isLightHex(bg);
    return derivePresetTokens(raw, {
      background: bg,
      accent,
      ribbon,
      fg: light ? pickLightModeInk(bg) : "#ffffff",
    });
  }

  function resolveThemeTokens(presetOrName, customOpts) {
    const preset = resolvePreset(presetOrName);
    const opts = customOpts && typeof customOpts === "object" ? customOpts : {};
    const accentOverride = opts.accentOverride && HEX_RE.test(String(opts.accentOverride).trim())
      ? normalizeHex(opts.accentOverride, preset.accent)
      : "";
    const bgOverride = opts.bgOverride && HEX_RE.test(String(opts.bgOverride).trim())
      ? normalizeHex(opts.bgOverride, preset.bg)
      : "";
    const ribbonOverride = opts.ribbonOverride && HEX_RE.test(String(opts.ribbonOverride).trim())
      ? normalizeHex(opts.ribbonOverride, accentOverride || preset.accent)
      : "";
    if (preset.name === "custom") {
      const bg = bgOverride || opts.customBg || preset.bg;
      const accent = accentOverride || opts.customAccent || preset.accent;
      const ribbon = ribbonOverride || accent;
      return deriveCustomTokens(bg, accent, ribbon);
    }
    if (bgOverride || accentOverride || ribbonOverride) {
      const raw = ABSTRACT_RAW_PRESETS.find((p) => p.name === preset.name) || preset;
      const ov = {};
      if (bgOverride) ov.bg = bgOverride;
      if (accentOverride) ov.accent = accentOverride;
      if (ribbonOverride) ov.ribbon = ribbonOverride;
      return derivePresetTokens(raw, ov);
    }
    return preset;
  }

  function buildThemeCss(presetOrName, customOpts) {
    const t = resolveThemeTokens(presetOrName, customOpts);
    const trackBg = hexToRgba(t.fg, 0.28);
    const dividerBg = hexToRgba(t.fg, t.light ? 0.14 : 0.13);
    const hoverBg = t.hoverBg || t.sidebarActive;
    const hoverFg = t.hoverFg || t.fg;
    const selectedBg = t.selectedBg || t.sidebarActive;
    const selectedFg = t.selectedFg || t.fg;
    const accentHover = t.accentHover || hoverBg;
    const linkColor =
      t.linkColor ||
      (contrastRatio(t.accent, t.bg) >= 4.5
        ? t.accent
        : ensureContrast(t.accent, t.card || t.bg, 4.5, t.fg));

    return `
:root,
html.agy-custom-theme-active,
html.agy-custom-theme-active body,
html.agy-custom-theme-active body[data-agy-theme] {
  --agy-theme-bg: ${t.bg};
  --agy-theme-sidebar: ${t.sidebar};
  --agy-theme-sidebar-active: ${selectedBg};
  --agy-theme-hover-bg: ${hoverBg};
  --agy-theme-hover-fg: ${hoverFg};
  --agy-theme-selected-bg: ${selectedBg};
  --agy-theme-selected-fg: ${selectedFg};
  --agy-hover-bg: ${hoverBg};
  --agy-hover-fg: ${hoverFg};
  --agy-text: ${t.fg};
  --agy-accent: ${t.accent};
  --agy-theme-new-chat-bg: ${t.newChatBg};
  --agy-theme-new-chat-border: ${t.newChatBorder};
  --agy-theme-new-chat-fg: ${t.newChatFg};
  --agy-theme-composer-bg: ${t.composerBg};
  --agy-theme-composer-border: ${t.composerBorder};
  --agy-theme-ssh-pill-bg: ${t.sshPillBg};
  --agy-theme-ssh-pill-border: ${t.sshPillBorder};
  --agy-theme-ssh-pill-fg: ${t.sshPillFg};
  --agy-theme-input-bg: ${t.inputBg};
  --agy-theme-input-focus-bg: ${t.inputFocusBg};
  --agy-theme-input-border: ${t.inputBorder};
  --agy-theme-placeholder: ${t.placeholder};
  --agy-theme-card: ${t.card};
  --agy-theme-secondary: ${t.secondary};
  --agy-theme-muted: ${t.muted};
  --agy-theme-border: ${t.border};
  --agy-theme-fg: ${t.fg};
  --agy-theme-fg-muted: ${t.fgMuted};
  --agy-theme-accent: ${t.accent};
  --agy-theme-accent-fg: ${t.accentFg};
  --agy-theme-ribbon: ${t.ribbon || t.accent};
  --agy-theme-surface: ${t.card};
  --agy-theme-raised: ${t.secondary};

  --body-background: ${t.bg} !important;
  --background: ${t.bg} !important;
  --color-background: ${t.bg} !important;
  --shell: ${t.bg} !important;
  --shell-canvas: ${t.bg} !important;
  --bg-primary: ${t.bg} !important;
  --bg-secondary: ${t.card} !important;
  --bg-tertiary: ${t.secondary} !important;

  --sidebar: ${t.sidebar} !important;
  --color-sidebar: ${t.sidebar} !important;
  --sidebar-secondary: ${selectedBg} !important;
  --color-sidebar-secondary: ${selectedBg} !important;
  --sidebar-accent: ${hoverBg} !important;
  --sidebar-accent-foreground: ${hoverFg} !important;
  --color-sidebar-accent: ${hoverBg} !important;
  --color-sidebar-accent-foreground: ${hoverFg} !important;
  --sidebar-muted: ${t.fgMuted} !important;
  --color-sidebar-muted: ${t.fgMuted} !important;
  --sidebar-foreground: ${t.fg} !important;
  --sidebar-border: ${t.border} !important;

  --card: ${t.card} !important;
  --color-card: ${t.card} !important;
  --card-border: ${t.border} !important;
  --color-card-border: ${t.border} !important;
  --card-foreground: ${t.fg} !important;
  --popover: ${t.card} !important;
  --popover-foreground: ${t.fg} !important;

  --secondary: ${t.secondary} !important;
  --color-secondary: ${t.secondary} !important;
  --secondary-foreground: ${t.fg} !important;
  --color-secondary-foreground: ${t.fg} !important;

  --muted: ${t.muted} !important;
  --color-muted: ${t.muted} !important;
  --muted-foreground: ${t.fgMuted} !important;
  --color-muted-foreground: ${t.fgMuted} !important;

  --foreground: ${t.fg} !important;
  --color-foreground: ${t.fg} !important;
  --text-primary: ${t.fg} !important;
  --text-secondary: ${t.fgMuted} !important;
  --text-muted: ${t.fgMuted} !important;

  --border: ${t.border} !important;
  --color-border: ${t.border} !important;
  --input: ${t.inputBg} !important;
  --bg-input: ${t.inputBg} !important;
  --bg-hover: ${hoverBg} !important;
  --hover-bg: ${hoverBg} !important;
  --hover-fg: ${hoverFg} !important;
  --surface-hover: ${hoverBg} !important;
  --focus-ring-color: ${t.accent} !important;
  --ring: ${t.accent} !important;

  --sdk-search-bg: ${t.inputBg} !important;
  --sdk-search-focus-bg: ${t.inputFocusBg} !important;
  --sdk-search-color: ${t.fg} !important;
  --sdk-search-icon-color: ${t.placeholder} !important;
  --sdk-input-bg: ${t.inputBg} !important;
  --sdk-nav-input-bg: ${t.inputBg} !important;
  --sdk-nav-input-color: ${t.fg} !important;

  --primary: ${t.accent} !important;
  --color-primary: ${t.accent} !important;
  --primary-foreground: ${t.accentFg} !important;
  --color-primary-foreground: ${t.accentFg} !important;
  --cta: ${t.accent} !important;
  --cta-foreground: ${t.accentFg} !important;
  --accent: ${hoverBg} !important;
  --color-accent: ${hoverBg} !important;
  --accent-foreground: ${hoverFg} !important;
  --color-accent-foreground: ${hoverFg} !important;
  --accent-hover: ${accentHover} !important;
  --link: ${linkColor} !important;
  --color-link: ${linkColor} !important;
  --placeholder: ${t.placeholder} !important;
  --color-placeholder: ${t.placeholder} !important;

  --onyx-raised: ${t.composerBg} !important;
  --onyx-selected: ${selectedBg} !important;
  --onyx-frame: ${t.bg} !important;
  --glass: ${t.composerBg} !important;
  --glass-border: ${t.composerBorder} !important;
  --glass-highlight: ${t.light ? "rgba(255, 255, 255, 0.85)" : "rgba(255, 255, 255, 0.09)"} !important;

  --vscode-editor-background: ${t.bg} !important;
  --vscode-sideBar-background: ${t.sidebar} !important;
  --vscode-sideBar-foreground: ${t.fg} !important;
  --vscode-sideBar-border: ${t.border} !important;
  --vscode-panel-background: ${t.card} !important;
  --vscode-titleBar-activeBackground: ${t.sidebar} !important;
  --vscode-menu-background: ${t.card} !important;
  --vscode-menu-separatorBackground: ${dividerBg} !important;
  --vscode-input-background: ${t.inputBg} !important;
  --vscode-input-border: ${t.inputBorder} !important;
  --vscode-list-hoverBackground: ${hoverBg} !important;
  --vscode-list-hoverForeground: ${hoverFg} !important;
  --vscode-list-activeSelectionBackground: ${selectedBg} !important;
  --vscode-list-activeSelectionForeground: ${selectedFg} !important;
  --vscode-foreground: ${t.fg} !important;
  --vscode-descriptionForeground: ${t.fgMuted} !important;
  --vscode-focusBorder: ${t.accent} !important;
  --vscode-widget-border: ${t.border} !important;

  --agy-m3-accent: ${t.accent} !important;
  --agy-m3-accent-fg: ${t.accentFg} !important;
  --agy-m3-text: ${t.fg} !important;
  --agy-m3-text-muted: ${t.fgMuted} !important;
  --agy-m3-surface: ${t.card} !important;
  --agy-m3-surface-subtle: ${t.secondary} !important;
  --agy-m3-surface-hover: ${hoverBg} !important;
  --agy-m3-surface-active: ${selectedBg} !important;
  --agy-m3-input-bg: ${t.inputBg} !important;
  --agy-m3-border: ${t.border} !important;
  --agy-m3-divider: ${dividerBg} !important;
  --agy-m3-track: ${trackBg} !important;

  color-scheme: ${t.light ? "light" : "dark"};
}

html.agy-custom-theme-active.agy-bg-active,
html.agy-custom-theme-active.agy-bg-active body,
html.agy-custom-theme-active.agy-bg-active body[data-agy-theme],
html.agy-custom-theme-active.agy-bg-active [data-theme] {
  --body-background: transparent !important;
  --background: transparent !important;
  --color-background: transparent !important;
  --shell: transparent !important;
  --shell-canvas: transparent !important;
  --bg-primary: transparent !important;
}

html.agy-custom-theme-active:not(.agy-bg-active) body,
html.agy-custom-theme-active:not(.agy-bg-active) #root {
  background-color: ${t.bg};
  color: ${t.fg};
}

html.agy-custom-theme-active.agy-bg-active body,
html.agy-custom-theme-active.agy-bg-active #root {
  background-color: transparent !important;
  color: ${t.fg};
}

html.agy-custom-theme-active [role="dialog"],
html.agy-custom-theme-active [role="alertdialog"],
html.agy-custom-theme-active [role="menu"],
html.agy-custom-theme-active [role="listbox"] {
  background-color: ${t.bg} !important;
  color: ${t.fg} !important;
  border-color: ${t.border} !important;
  --background: ${t.bg} !important;
  --color-background: ${t.bg} !important;
  --bg-primary: ${t.bg} !important;
  --bg-secondary: ${t.card} !important;
  --bg-tertiary: ${t.secondary} !important;
  --sidebar: ${t.sidebar} !important;
  --color-sidebar: ${t.sidebar} !important;
  --card: ${t.card} !important;
  --color-card: ${t.card} !important;
  --popover: ${t.card} !important;
  --secondary: ${t.secondary} !important;
  --muted: ${t.muted} !important;
  --border: ${t.border} !important;
  --foreground: ${t.fg} !important;
  --text-primary: ${t.fg} !important;
  --muted-foreground: ${t.fgMuted} !important;
  --text-muted: ${t.fgMuted} !important;
  --primary: ${t.accent} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"],
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="alertdialog"] {
  background-color: color-mix(in srgb, ${t.bg} 74%, transparent) !important;
  backdrop-filter: blur(min(var(--agy-panel-blur, 12px), 12px)) !important;
  -webkit-backdrop-filter: blur(min(var(--agy-panel-blur, 12px), 12px)) !important;
  border: 1px solid ${t.border} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="menu"],
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="listbox"],
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass #agy-account-menu {
  background-color: color-mix(in srgb, ${t.card} 94%, transparent) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  border: 1px solid ${t.border} !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32) !important;
}

html.agy-custom-theme-active [role="dialog"] .settings-sidebar,
html.agy-custom-theme-active [role="dialog"] > aside,
html.agy-custom-theme-active [role="dialog"] > nav,
html.agy-custom-theme-active [role="dialog"] [class*="bg-sidebar"] {
  background-color: ${t.sidebar} !important;
  color: ${t.fg} !important;
  border-color: ${t.border} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] .settings-sidebar,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] > aside,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] > nav,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-sidebar"] {
  background-color: color-mix(in srgb, ${t.sidebar} 58%, transparent) !important;
}

html.agy-custom-theme-active [role="dialog"] .settings-col,
html.agy-custom-theme-active [role="dialog"] [class*="bg-background"] {
  background-color: ${t.bg} !important;
  color: ${t.fg} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] .settings-col,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-background"] {
  background-color: transparent !important;
}

html.agy-custom-theme-active [role="dialog"] h1,
html.agy-custom-theme-active [role="dialog"] h2,
html.agy-custom-theme-active [role="dialog"] h3,
html.agy-custom-theme-active [role="dialog"] h4,
html.agy-custom-theme-active [role="dialog"] .settings-heading,
html.agy-custom-theme-active [role="dialog"] .native-card-title {
  color: ${t.fg} !important;
}

html.agy-custom-theme-active [role="dialog"] .settings-sub,
html.agy-custom-theme-active [role="dialog"] .native-card-desc,
html.agy-custom-theme-active [role="dialog"] [class*="text-muted"],
html.agy-custom-theme-active [role="dialog"] [class*="text-zinc-400"],
html.agy-custom-theme-active [role="dialog"] [class*="text-zinc-500"],
html.agy-custom-theme-active [role="dialog"] [class*="text-neutral-400"],
html.agy-custom-theme-active [role="dialog"] [class*="text-neutral-500"],
html.agy-custom-theme-active [role="dialog"] [class*="text-gray-400"],
html.agy-custom-theme-active [role="dialog"] [class*="text-gray-500"] {
  color: ${t.fgMuted} !important;
}

html.agy-custom-theme-active [role="dialog"] .native-card,
html.agy-custom-theme-active [role="dialog"] [class*="bg-card"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-popover"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-zinc-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-zinc-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-neutral-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-neutral-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-slate-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-slate-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-gray-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-gray-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *) {
  background-color: ${t.card} !important;
  border-color: ${t.border} !important;
  color: ${t.fg} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] .native-card,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-card"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-popover"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-zinc-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-zinc-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-neutral-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-neutral-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-slate-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-slate-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-gray-900"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-gray-800"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *) {
  background-color: color-mix(in srgb, ${t.card} 60%, transparent) !important;
}

html.agy-custom-theme-active [role="dialog"] [class*="bg-secondary"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="bg-muted"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *) {
  background-color: ${t.secondary} !important;
  border-color: ${t.border} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-secondary"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] [class*="bg-muted"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *) {
  background-color: color-mix(in srgb, ${t.secondary} 58%, transparent) !important;
}

html.agy-custom-theme-active [role="dialog"] [class*="border-zinc-"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="border-neutral-"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="border-slate-"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="border-gray-"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="border-white/"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *),
html.agy-custom-theme-active [role="dialog"] [class*="border-black/"]:not(#agy-appearance-panel *):not([id^="theme-light-"] *):not([id^="theme-dark-"] *) {
  border-color: ${t.border} !important;
}

html.agy-custom-theme-active [role="dialog"] button[aria-selected="true"],
html.agy-custom-theme-active [role="dialog"] button[data-state="active"],
html.agy-custom-theme-active [role="dialog"] button[aria-current="page"],
html.agy-custom-theme-active [role="dialog"] .settings-nav button.is-active,
html.agy-custom-theme-active [role="dialog"] [role="tab"][aria-selected="true"] {
  background-color: ${selectedBg} !important;
  color: ${selectedFg} !important;
}

html.agy-custom-theme-active [role="dialog"] button[aria-selected="true"] *,
html.agy-custom-theme-active [role="dialog"] button[data-state="active"] *,
html.agy-custom-theme-active [role="dialog"] button[aria-current="page"] *,
html.agy-custom-theme-active [role="dialog"] .settings-nav button.is-active *,
html.agy-custom-theme-active [role="dialog"] [role="tab"][aria-selected="true"] * {
  color: ${selectedFg} !important;
}

html.agy-custom-theme-active [role="dialog"] [role="switch"][aria-checked="true"],
html.agy-custom-theme-active [role="dialog"] [role="switch"][data-state="checked"] {
  background-color: ${t.accent} !important;
}

html.agy-custom-theme-active [role="dialog"] #agy-appearance-panel {
  background-color: ${t.card} !important;
  border-color: ${t.border} !important;
  color: ${t.fg} !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role="dialog"] #agy-appearance-panel {
  background-color: color-mix(in srgb, ${t.card} 58%, transparent) !important;
}

html.agy-custom-theme-active [role="dialog"] input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([placeholder*="Search" i]):not([type="search"]),
html.agy-custom-theme-active [role="dialog"] select,
html.agy-custom-theme-active #agy-appearance-panel input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-settings-accounts-view input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-add-account-modal input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]) {
  background-color: ${t.inputBg} !important;
  color: ${t.fg} !important;
  border-color: ${t.inputBorder} !important;
}

html.agy-custom-theme-active [role="dialog"] input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([placeholder*="Search" i]):not([type="search"]):focus,
html.agy-custom-theme-active #agy-appearance-panel input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):focus,
html.agy-custom-theme-active #agy-settings-accounts-view input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):focus,
html.agy-custom-theme-active #agy-add-account-modal input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):focus {
  background-color: ${t.inputFocusBg} !important;
  border-color: ${t.accent} !important;
}

html.agy-custom-theme-active input::placeholder,
html.agy-custom-theme-active textarea::placeholder {
  color: ${t.placeholder} !important;
  opacity: 1;
}

html.agy-custom-theme-active .surface-composer {
  background: transparent !important;
  background-color: transparent !important;
  padding: 0 !important;
  border: 0 !important;
  box-shadow: none !important;
}

html.agy-custom-theme-active .surface-composer > .surface-composer-card,
html.agy-custom-theme-active .surface-composer:focus-within > .surface-composer-card,
html.agy-custom-theme-active .surface-composer-card {
  background-color: ${t.composerBg} !important;
  border: 1px solid ${t.composerBorder} !important;
  box-shadow: 0 6px 20px rgba(0, 0, 0, ${t.light ? "0.08" : "0.24"}) !important;
}

html.agy-custom-theme-active.agy-bg-active.agy-bg-glass .surface-composer > .surface-composer-card,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass .surface-composer:focus-within > .surface-composer-card,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass .surface-composer-card {
  background-color: color-mix(in srgb, ${t.bg} 72%, transparent) !important;
  backdrop-filter: blur(min(var(--agy-panel-blur, 10px), 12px)) !important;
  -webkit-backdrop-filter: blur(min(var(--agy-panel-blur, 10px), 12px)) !important;
  border: 1px solid ${t.border} !important;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.16) !important;
}

html.agy-custom-theme-active .surface-composer-card textarea,
html.agy-custom-theme-active .surface-composer-card input,
html.agy-custom-theme-active .surface-composer-card form,
html.agy-custom-theme-active .surface-composer-card section,
html.agy-custom-theme-active .surface-composer-card p,
html.agy-custom-theme-active .surface-composer-card [contenteditable],
html.agy-custom-theme-active .surface-composer-card [data-lexical-editor],
html.agy-custom-theme-active .surface-composer-card [role="textbox"],
html.agy-custom-theme-active .surface-composer-card .ProseMirror,
html.agy-custom-theme-active .surface-composer-card [data-agy-role="composer"],
html.agy-custom-theme-active .surface-composer-card div:not([data-testid="holiday-snow-overlay"]):not([role="button"]):not([role="menu"]):not([role="listbox"]):not([role="tooltip"]),
html.agy-custom-theme-active [data-agy-role="composer"] textarea,
html.agy-custom-theme-active [data-agy-role="composer"] input,
html.agy-custom-theme-active [data-agy-role="composer"] form,
html.agy-custom-theme-active [data-agy-role="composer"] section,
html.agy-custom-theme-active [data-agy-role="composer"] p,
html.agy-custom-theme-active [data-agy-role="composer"] [contenteditable],
html.agy-custom-theme-active [data-agy-role="composer"] [data-lexical-editor],
html.agy-custom-theme-active [data-agy-role="composer"] [role="textbox"],
html.agy-custom-theme-active [data-agy-role="composer"] .ProseMirror,
html.agy-custom-theme-active [data-agy-role="composer"] div:not([data-testid="holiday-snow-overlay"]):not([role="button"]):not([role="menu"]):not([role="listbox"]):not([role="tooltip"]) {
  background: transparent !important;
  background-color: transparent !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
}

html.agy-custom-theme-active .agy-btn-primary,
html.agy-custom-theme-active .surface-composer-card button.agy-send-button,
html.agy-custom-theme-active .surface-composer-card button[data-testid="send-button"],
html.agy-custom-theme-active .surface-composer-card button[type="submit"],
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Send" i],
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Submit" i],
html.agy-custom-theme-active [data-agy-role="composer"] button.agy-send-button,
html.agy-custom-theme-active [data-agy-role="composer"] button[data-testid="send-button"],
html.agy-custom-theme-active [data-agy-role="composer"] button[type="submit"],
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Send" i],
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Submit" i],
html.agy-custom-theme-active [data-agy-role="composer-submit"] {
  background: ${t.accent} !important;
  background-color: ${t.accent} !important;
  color: ${t.accentFg} !important;
  border: none !important;
  border-color: transparent !important;
}

html.agy-custom-theme-active .surface-composer-card button.agy-send-button:disabled,
html.agy-custom-theme-active .surface-composer-card button[data-testid="send-button"]:disabled,
html.agy-custom-theme-active [data-agy-role="composer"] button.agy-send-button:disabled,
html.agy-custom-theme-active [data-agy-role="composer"] button[data-testid="send-button"]:disabled,
html.agy-custom-theme-active [data-agy-role="composer-submit"]:disabled {
  background: color-mix(in srgb, ${t.accent} 45%, ${t.card}) !important;
  background-color: color-mix(in srgb, ${t.accent} 45%, ${t.card}) !important;
  color: ${t.accentFg} !important;
  opacity: 0.72 !important;
}

html.agy-custom-theme-active .surface-composer-card button.agy-send-button svg,
html.agy-custom-theme-active .surface-composer-card button[data-testid="send-button"] svg,
html.agy-custom-theme-active .surface-composer-card button[type="submit"] svg,
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Send" i] svg,
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Submit" i] svg,
html.agy-custom-theme-active [data-agy-role="composer"] button.agy-send-button svg,
html.agy-custom-theme-active [data-agy-role="composer"] button[data-testid="send-button"] svg,
html.agy-custom-theme-active [data-agy-role="composer"] button[type="submit"] svg,
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Send" i] svg,
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Submit" i] svg,
html.agy-custom-theme-active [data-agy-role="composer-submit"] svg {
  color: ${t.accentFg} !important;
  stroke: currentColor !important;
  opacity: 1 !important;
}

html.agy-custom-theme-active .surface-composer-card button.agy-send-button svg[fill="none"] path,
html.agy-custom-theme-active .surface-composer-card button[data-testid="send-button"] svg[fill="none"] path,
html.agy-custom-theme-active .surface-composer-card button[type="submit"] svg[fill="none"] path,
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Send" i] svg[fill="none"] path,
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Submit" i] svg[fill="none"] path,
html.agy-custom-theme-active [data-agy-role="composer"] button.agy-send-button svg[fill="none"] path,
html.agy-custom-theme-active [data-agy-role="composer"] button[data-testid="send-button"] svg[fill="none"] path,
html.agy-custom-theme-active [data-agy-role="composer"] button[type="submit"] svg[fill="none"] path,
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Send" i] svg[fill="none"] path,
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Submit" i] svg[fill="none"] path,
html.agy-custom-theme-active [data-agy-role="composer-submit"] svg[fill="none"] path {
  stroke: currentColor !important;
  fill: none !important;
}

html.agy-custom-theme-active .surface-composer-card button.agy-send-button svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active .surface-composer-card button[data-testid="send-button"] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active .surface-composer-card button[type="submit"] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Send" i] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Submit" i] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active [data-agy-role="composer"] button.agy-send-button svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active [data-agy-role="composer"] button[data-testid="send-button"] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active [data-agy-role="composer"] button[type="submit"] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Send" i] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Submit" i] svg:not([fill="none"]) path:not([fill="none"]),
html.agy-custom-theme-active [data-agy-role="composer-submit"] svg:not([fill="none"]) path:not([fill="none"]) {
  fill: currentColor !important;
}

html.agy-custom-theme-active .surface-composer-card [data-testid="voice-live-pill"]:not([class*="bg-red-"]),
html.agy-custom-theme-active [data-agy-role="composer"] [data-testid="voice-live-pill"]:not([class*="bg-red-"]) {
  background: color-mix(in srgb, ${t.accent} 18%, ${t.card}) !important;
  background-color: color-mix(in srgb, ${t.accent} 18%, ${t.card}) !important;
  color: ${t.fg} !important;
  border: 1px solid color-mix(in srgb, ${t.accent} 32%, ${t.border}) !important;
  box-shadow: none !important;
}

html.agy-custom-theme-active .surface-composer-card [data-testid="voice-live-pill"]:not([class*="bg-red-"]):hover,
html.agy-custom-theme-active [data-agy-role="composer"] [data-testid="voice-live-pill"]:not([class*="bg-red-"]):hover {
  background: ${hoverBg} !important;
  background-color: ${hoverBg} !important;
  color: ${hoverFg} !important;
  opacity: 1 !important;
}

html.agy-custom-theme-active .surface-composer-card [data-testid="voice-live-pill"]:not([class*="bg-red-"]) svg,
html.agy-custom-theme-active [data-agy-role="composer"] [data-testid="voice-live-pill"]:not([class*="bg-red-"]) svg {
  color: ${t.fg} !important;
}

html.agy-custom-theme-active .surface-composer-card button[data-tooltip-id="input-send-button-record-tooltip"]:not([class*="bg-red-"]),
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Record voice" i]:not([class*="bg-red-"]),
html.agy-custom-theme-active [data-agy-role="composer"] button[data-tooltip-id="input-send-button-record-tooltip"]:not([class*="bg-red-"]),
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Record voice" i]:not([class*="bg-red-"]) {
  background: transparent !important;
  background-color: transparent !important;
  color: ${t.fg} !important;
  border: none !important;
}

html.agy-custom-theme-active .surface-composer-card button[data-tooltip-id="input-send-button-record-tooltip"]:not([class*="bg-red-"]):hover,
html.agy-custom-theme-active .surface-composer-card button[aria-label*="Record voice" i]:not([class*="bg-red-"]):hover,
html.agy-custom-theme-active [data-agy-role="composer"] button[data-tooltip-id="input-send-button-record-tooltip"]:not([class*="bg-red-"]):hover,
html.agy-custom-theme-active [data-agy-role="composer"] button[aria-label*="Record voice" i]:not([class*="bg-red-"]):hover {
  background: ${hoverBg} !important;
  background-color: ${hoverBg} !important;
  color: ${hoverFg} !important;
}

/* High-contrast interactive hover, focus, selected, and highlighted states across
   sidebar rows, dropdown menus, tabs, dialog controls, buttons, list items, and links. */
html.agy-custom-theme-active a {
  color: ${linkColor} !important;
}

html.agy-custom-theme-active a:hover,
html.agy-custom-theme-active a:focus-visible {
  color: ${hoverFg} !important;
  text-decoration: underline;
}

html.agy-custom-theme-active aside button:not(.agy-btn-primary):not([role="switch"]):hover,
html.agy-custom-theme-active aside a:hover,
html.agy-custom-theme-active aside [role="button"]:hover,
html.agy-custom-theme-active nav button:not(.agy-btn-primary):not([role="switch"]):hover,
html.agy-custom-theme-active nav a:hover,
html.agy-custom-theme-active nav [role="button"]:hover,
html.agy-custom-theme-active .sidebar button:not(.agy-btn-primary):not([role="switch"]):hover,
html.agy-custom-theme-active .agy-sidebar-row:hover,
html.agy-custom-theme-active .agy-sidebar-row:focus-visible,
html.agy-custom-theme-active [data-testid="conversation-row-history"]:hover,
html.agy-custom-theme-active [data-testid="conversation-row-history"]:focus-visible,
html.agy-custom-theme-active [role="dialog"] .settings-sidebar button:not([role="switch"]):hover,
html.agy-custom-theme-active [role="dialog"] > aside button:not([role="switch"]):hover,
html.agy-custom-theme-active [role="dialog"] > nav button:not([role="switch"]):hover,
html.agy-custom-theme-active [role="dialog"] [role="tab"]:hover,
html.agy-custom-theme-active [role="dialog"] [role="tab"]:focus-visible,
html.agy-custom-theme-active [role="dialog"] button:not(.agy-btn-primary):not(.agy-color-swatch):not(.agy-accent-swatch):not(.agy-color-swatch-btn):not(.agy-bg-color):not(.agy-m3-remove-btn):not([role="switch"]):not([class*="bg-red-"]):hover,
html.agy-custom-theme-active [role="dialog"] button:not(.agy-btn-primary):not(.agy-color-swatch):not(.agy-accent-swatch):not(.agy-color-swatch-btn):not(.agy-bg-color):not(.agy-m3-remove-btn):not([role="switch"]):not([class*="bg-red-"]):focus-visible,
html.agy-custom-theme-active [role="menu"] [role="menuitem"]:hover,
html.agy-custom-theme-active [role="menu"] [role="menuitem"][data-highlighted],
html.agy-custom-theme-active [role="menu"] [role="menuitem"]:focus-visible,
html.agy-custom-theme-active [role="menu"] button:not(.agy-m3-remove-btn):not([class*="bg-red-"]):hover,
html.agy-custom-theme-active [role="listbox"] [role="option"]:hover,
html.agy-custom-theme-active [role="listbox"] [role="option"][data-highlighted],
html.agy-custom-theme-active [role="listbox"] [role="option"]:focus-visible,
html.agy-custom-theme-active [role="menuitem"]:hover,
html.agy-custom-theme-active [role="menuitem"][data-highlighted],
html.agy-custom-theme-active [role="option"]:hover,
html.agy-custom-theme-active [role="option"][data-highlighted],
html.agy-custom-theme-active li[role="option"]:hover,
html.agy-custom-theme-active li[role="menuitem"]:hover,
html.agy-custom-theme-active [role="button"]:not(.agy-btn-primary):not(.agy-color-swatch):not(.agy-accent-swatch):not(.agy-color-swatch-btn):not(.agy-bg-color):not(.agy-m3-remove-btn):not([role="switch"]):not([class*="bg-red-"]):hover,
html.agy-custom-theme-active button:not(.agy-btn-primary):not(.agy-send-button):not([data-testid="send-button"]):not([data-agy-role="composer-submit"]):not(.agy-color-swatch):not(.agy-accent-swatch):not(.agy-color-swatch-btn):not(.agy-bg-color):not(.agy-m3-remove-btn):not([role="switch"]):not([class*="bg-red-"]):hover {
  background: ${hoverBg} !important;
  background-color: ${hoverBg} !important;
  color: ${hoverFg} !important;
}

html.agy-custom-theme-active aside button:not(.agy-btn-primary):not([role="switch"]):hover *,
html.agy-custom-theme-active aside a:hover *,
html.agy-custom-theme-active aside [role="button"]:hover *,
html.agy-custom-theme-active nav button:not(.agy-btn-primary):not([role="switch"]):hover *,
html.agy-custom-theme-active nav a:hover *,
html.agy-custom-theme-active nav [role="button"]:hover *,
html.agy-custom-theme-active .agy-sidebar-row:hover *,
html.agy-custom-theme-active [data-testid="conversation-row-history"]:hover *,
html.agy-custom-theme-active [role="dialog"] .settings-sidebar button:not([role="switch"]):hover *,
html.agy-custom-theme-active [role="dialog"] [role="tab"]:hover *,
html.agy-custom-theme-active [role="menu"] [role="menuitem"]:hover *,
html.agy-custom-theme-active [role="menu"] [role="menuitem"][data-highlighted] *,
html.agy-custom-theme-active [role="listbox"] [role="option"]:hover *,
html.agy-custom-theme-active [role="listbox"] [role="option"][data-highlighted] *,
html.agy-custom-theme-active [role="button"]:not(.agy-btn-primary):not(.agy-theme-card):not(.agy-bg-card):not(.agy-color-swatch):not(.agy-accent-swatch):not(.agy-color-swatch-btn):not(.agy-bg-color):not(.agy-m3-remove-btn):not([role="switch"]):not([class*="bg-red-"]):hover *,
html.agy-custom-theme-active button:not(.agy-btn-primary):not(.agy-send-button):not([data-testid="send-button"]):not([data-agy-role="composer-submit"]):not(.agy-theme-card):not(.agy-bg-card):not(.agy-color-swatch):not(.agy-accent-swatch):not(.agy-color-swatch-btn):not(.agy-bg-color):not(.agy-m3-remove-btn):not([role="switch"]):not([class*="bg-red-"]):hover * {
  color: ${hoverFg} !important;
}

html.agy-custom-theme-active .agy-sidebar-row[data-selected="true"],
html.agy-custom-theme-active .agy-sidebar-row[aria-selected="true"],
html.agy-custom-theme-active [data-testid="conversation-row-history"][data-selected="true"],
html.agy-custom-theme-active [data-testid="conversation-row-history"][aria-selected="true"],
html.agy-custom-theme-active [role="option"][aria-selected="true"],
html.agy-custom-theme-active [role="menuitem"][aria-selected="true"],
html.agy-custom-theme-active [role="tab"][aria-selected="true"] {
  background-color: ${selectedBg} !important;
  color: ${selectedFg} !important;
}

html.agy-custom-theme-active .agy-sidebar-row[data-selected="true"] *,
html.agy-custom-theme-active .agy-sidebar-row[aria-selected="true"] *,
html.agy-custom-theme-active [data-testid="conversation-row-history"][data-selected="true"] *,
html.agy-custom-theme-active [data-testid="conversation-row-history"][aria-selected="true"] *,
html.agy-custom-theme-active [role="option"][aria-selected="true"] *,
html.agy-custom-theme-active [role="menuitem"][aria-selected="true"] *,
html.agy-custom-theme-active [role="tab"][aria-selected="true"] * {
  color: ${selectedFg} !important;
}

html.agy-custom-theme-active .agy-btn-primary:hover,
html.agy-custom-theme-active .agy-btn-primary:focus-visible {
  background-color: ${t.accent} !important;
  color: ${t.accentFg} !important;
  filter: brightness(1.06);
}
`;
  }

  function isCustomThemeModEnabled(mods) {
    if (!mods || typeof mods !== "object") return true;
    return mods.customTheme !== false;
  }

  function resolveEffectiveTheme(themeCfg, mods) {
    if (!isCustomThemeModEnabled(mods)) {
      return { active: false, tokens: resolvePreset("default") };
    }
    const cfg = themeCfg && typeof themeCfg === "object" ? themeCfg : {};
    const name = String(cfg.name || "default").trim().toLowerCase();
    const hasOverrides = Boolean(cfg.accentOverride || cfg.bgOverride || cfg.ribbonOverride);
    if (name === "default" && !hasOverrides) {
      return { active: false, tokens: resolvePreset("default") };
    }
    return {
      active: true,
      tokens: resolveThemeTokens(name, {
        customBg: cfg.customBg,
        customAccent: cfg.customAccent,
        accentOverride: cfg.accentOverride || "",
        bgOverride: cfg.bgOverride || "",
        ribbonOverride: cfg.ribbonOverride || "",
      }),
    };
  }

  const api = {
    THEME_PRESETS,
    PRESET_ALIASES,
    ACCENT_SWATCHES,
    BG_SWATCHES,
    RIBBON_SWATCHES,
    resolvePreset,
    resolveThemeTokens,
    deriveCustomTokens,
    buildThemeCss,
    isCustomThemeModEnabled,
    resolveEffectiveTheme,
    isLightHex,
    hexToRgb,
    relativeLuminance,
    contrastRatio,
  };

  if (typeof window !== "undefined") {
    window.__agyThemePresets = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
