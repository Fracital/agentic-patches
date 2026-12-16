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
    return relativeLuminance(hex) > 0.4;
  }

  function pickContrastFg(bgHex, darkCandidate, lightCandidate) {
    const dark = darkCandidate || "#0a0a0c";
    const light = lightCandidate || "#ffffff";
    return contrastRatio(dark, bgHex) >= contrastRatio(light, bgHex)
      ? dark
      : light;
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

  // Compact accent color swatches for recoloring any theme + background shader.
  const ACCENT_SWATCHES = Object.freeze([
    Object.freeze({ name: "Abstract White", hex: "#f4f5f6" }),
    Object.freeze({ name: "Blue", hex: "#5b8cff" }),
    Object.freeze({ name: "Cyan", hex: "#4cc9f0" }),
    Object.freeze({ name: "Violet", hex: "#a855f7" }),
    Object.freeze({ name: "Pink", hex: "#ff2a6d" }),
    Object.freeze({ name: "Emerald", hex: "#7bd389" }),
    Object.freeze({ name: "Amber", hex: "#fabd2f" }),
    Object.freeze({ name: "Coral", hex: "#ff7a45" }),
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
      name: "default",
      label: "Default",
      description: "Native Antigravity theme.",
      native: true,
      background: "#141418",
      accent: "#f4f5f6",
      fg: "#f3f3f7",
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
    const bg = normalizeHex(ov.background || ov.bg || raw.background || raw.bg, "#08080a");
    const accent = normalizeHex(ov.accent || raw.accent, "#f4f5f6");
    const light = isLightHex(bg);
    const baseFg = normalizeHex(ov.fg || raw.fg, light ? "#111111" : "#f2f2f2");

    // Abstract v2 surface scale: surface = 96% bg + 4% fg, raised = 93% bg + 7% fg, hover = 91% bg + 9% fg.
    const sidebar = raw.sidebar && !ov.background && !ov.bg
      ? raw.sidebar
      : light
        ? mixHex(bg, baseFg, 0.95)
        : mixHex(bg, baseFg, 0.96);
    const card = raw.card && !ov.background && !ov.bg
      ? raw.card
      : light
        ? mixHex(bg, "#ffffff", 0.35)
        : mixHex(bg, baseFg, 0.93);
    const secondary = raw.secondary && !ov.background && !ov.bg
      ? raw.secondary
      : light
        ? mixHex(bg, baseFg, 0.92)
        : mixHex(bg, baseFg, 0.89);
    const muted = raw.muted && !ov.background && !ov.bg
      ? raw.muted
      : light
        ? mixHex(bg, baseFg, 0.94)
        : mixHex(bg, baseFg, 0.92);
    const composerBg = raw.composerBg && !ov.background && !ov.bg
      ? raw.composerBg
      : light
        ? mixHex(bg, "#ffffff", 0.28)
        : mixHex(bg, baseFg, 0.93);
    const inputBg = raw.inputBg && !ov.background && !ov.bg
      ? raw.inputBg
      : light
        ? mixHex(bg, baseFg, 0.96)
        : mixHex(bg, baseFg, 0.95);
    const inputFocusBg = raw.inputFocusBg && !ov.background && !ov.bg
      ? raw.inputFocusBg
      : light
        ? "#ffffff"
        : mixHex(bg, baseFg, 0.90);
    const border = raw.border && !ov.background && !ov.bg
      ? raw.border
      : light
        ? mixHex(baseFg, bg, 0.18)
        : mixHex(baseFg, bg, 0.15);
    const inputBorder = light ? mixHex(baseFg, bg, 0.24) : mixHex(baseFg, bg, 0.22);
    const composerBorder = light ? mixHex(baseFg, bg, 0.22) : mixHex(baseFg, bg, 0.20);

    // Ensure primary & muted foregrounds stay crisp (AA+ >= 4.7:1) on bg, card, and inputs.
    const fg = ensureContrast(baseFg, card, 5.5, light ? "#111111" : "#f4f5f6");
    const rawMuted = mixHex(fg, bg, light ? 0.68 : 0.64);
    const fgMuted = ensureContrast(rawMuted, card, 4.7, fg);
    const placeholder = ensureContrast(mixHex(fg, inputBg, 0.62), inputBg, 4.5, fg);

    // Accent-driven interactive surfaces: subtle tint so monochrome accents stay monochrome
    // and chromatic accents cleanly tint active rows/pills without looking garish.
    const sidebarActive = light ? mixHex(accent, bg, 0.13) : mixHex(accent, bg, 0.15);
    const newChatBg = light ? mixHex(accent, "#ffffff", 0.10) : mixHex(accent, bg, 0.14);
    const newChatBorder = light ? mixHex(accent, bg, 0.34) : mixHex(accent, bg, 0.34);
    const newChatFg = pickContrastFg(newChatBg, "#111111", "#f4f5f6");
    const sshPillBg = light ? mixHex(accent, bg, 0.14) : mixHex(accent, bg, 0.16);
    const sshPillBorder = light ? mixHex(accent, bg, 0.38) : mixHex(accent, bg, 0.38);
    const sshPillFg = pickContrastFg(sshPillBg, "#111111", "#f4f5f6");
    const accentFg = pickContrastFg(accent, "#0a0a0c", "#ffffff");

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
    };
  }

  const THEME_PRESETS = ABSTRACT_RAW_PRESETS.map((raw) =>
    Object.freeze(derivePresetTokens(raw))
  );

  // Backward-compatible aliases for previously saved localStorage names.
  const PRESET_ALIASES = Object.freeze({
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

  function deriveCustomTokens(customBg, customAccent) {
    const raw = ABSTRACT_RAW_PRESETS.find((p) => p.name === "custom") || {
      name: "custom",
      label: "Custom",
      background: "#0b0b10",
      accent: "#f4f5f6",
    };
    const bg = normalizeHex(customBg, "#0b0b10");
    const accent = normalizeHex(customAccent, "#f4f5f6");
    const light = isLightHex(bg);
    return derivePresetTokens(raw, {
      background: bg,
      accent,
      fg: light ? "#111111" : "#f2f2f2",
    });
  }

  function resolveThemeTokens(presetOrName, customOpts) {
    const preset = resolvePreset(presetOrName);
    const opts = customOpts && typeof customOpts === "object" ? customOpts : {};
    const accentOverride = opts.accentOverride && HEX_RE.test(String(opts.accentOverride).trim())
      ? normalizeHex(opts.accentOverride, preset.accent)
      : "";
    if (preset.name === "custom") {
      const bg = opts.customBg || preset.bg;
      const accent = accentOverride || opts.customAccent || preset.accent;
      return deriveCustomTokens(bg, accent);
    }
    if (accentOverride && accentOverride !== preset.accent) {
      const raw = ABSTRACT_RAW_PRESETS.find((p) => p.name === preset.name) || preset;
      return derivePresetTokens(raw, { accent: accentOverride });
    }
    return preset;
  }

  function buildThemeCss(presetOrName, customOpts) {
    const t = resolveThemeTokens(presetOrName, customOpts);
    const trackBg = hexToRgba(t.fg, 0.28);
    const dividerBg = hexToRgba(t.fg, t.light ? 0.14 : 0.13);
    const accentHover = mixHex(t.accent, t.bg, t.light ? 0.14 : 0.22);
    const linkColor =
      contrastRatio(t.accent, t.bg) >= 4.5
        ? t.accent
        : mixHex(t.accent, t.fg, 0.5);

    return `
:root,
html.agy-custom-theme-active,
html.agy-custom-theme-active body,
html.agy-custom-theme-active body[data-agy-theme] {
  --agy-theme-bg: ${t.bg};
  --agy-theme-sidebar: ${t.sidebar};
  --agy-theme-sidebar-active: ${t.sidebarActive};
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
  --sidebar-secondary: ${t.sidebarActive} !important;
  --color-sidebar-secondary: ${t.sidebarActive} !important;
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
  --bg-hover: ${t.sidebarActive} !important;
  --row-bg: ${t.sidebarActive} !important;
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
  --accent: ${t.sidebarActive} !important;
  --accent-foreground: ${t.fg} !important;
  --accent-hover: ${accentHover} !important;
  --link: ${linkColor} !important;
  --color-link: ${linkColor} !important;
  --placeholder: ${t.placeholder} !important;
  --color-placeholder: ${t.placeholder} !important;

  --onyx-raised: ${t.composerBg} !important;
  --onyx-selected: ${t.sidebarActive} !important;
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
  --vscode-list-hoverBackground: ${t.sidebarActive} !important;
  --vscode-list-activeSelectionBackground: ${t.sidebarActive} !important;
  --vscode-list-activeSelectionForeground: ${t.fg} !important;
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
  --agy-m3-surface-hover: ${t.sidebarActive} !important;
  --agy-m3-surface-active: ${t.sidebarActive} !important;
  --agy-m3-input-bg: ${t.inputBg} !important;
  --agy-m3-border: ${t.border} !important;
  --agy-m3-divider: ${dividerBg} !important;
  --agy-m3-track: ${trackBg} !important;

  color-scheme: ${t.light ? "light" : "dark"};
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

html.agy-custom-theme-active #agy-appearance-panel input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-settings-accounts-view input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-add-account-modal input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]) {
  background-color: ${t.inputBg} !important;
  color: ${t.fg} !important;
  border-color: ${t.inputBorder} !important;
}

html.agy-custom-theme-active input[type="search"]:focus,
html.agy-custom-theme-active [role="searchbox"]:focus,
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

html.agy-custom-theme-active .agy-btn-primary {
  background-color: ${t.accent} !important;
  color: ${t.accentFg} !important;
}
`;
  }

  const api = {
    THEME_PRESETS,
    PRESET_ALIASES,
    ACCENT_SWATCHES,
    resolvePreset,
    resolveThemeTokens,
    deriveCustomTokens,
    buildThemeCss,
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
