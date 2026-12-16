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
    return relativeLuminance(hex) > 0.36;
  }

  function pickContrastFg(bgHex, darkCandidate, lightCandidate) {
    const dark = darkCandidate || "#111318";
    const light = lightCandidate || "#ffffff";
    return contrastRatio(dark, bgHex) >= contrastRatio(light, bgHex)
      ? dark
      : light;
  }

  // Hand-picked, high-contrast tokens tuned for Antigravity 2.0 UI surfaces.
  // Primary text (fg) guarantees >= 7:1 WCAG AAA contrast on bg, sidebar, card, composerBg, and inputBg.
  // Muted text (fgMuted), placeholder, and interactive pills guarantee >= 4.5:1 WCAG AA contrast.
  const RAW_PRESETS = [
    {
      name: "default",
      label: "Default",
      native: true,
      light: false,
      bg: "#141418",
      sidebar: "#0f1014",
      sidebarActive: "#232031",
      newChatBg: "#1e1b2a",
      newChatBorder: "#453b63",
      newChatFg: "#f2effa",
      composerBg: "#1a1a21",
      composerBorder: "#343442",
      sshPillBg: "#1c1829",
      sshPillBorder: "#4b3b75",
      sshPillFg: "#e2d4ff",
      inputBg: "#0d0d11",
      inputFocusBg: "#16161d",
      inputBorder: "#383847",
      placeholder: "#9494a8",
      card: "#1b1b22",
      secondary: "#252530",
      muted: "#20202a",
      border: "#30303d",
      fg: "#f3f3f7",
      fgMuted: "#a4a4b4",
      accent: "#9333ea",
      accentFg: "#ffffff",
    },
    {
      name: "light",
      label: "Light",
      light: true,
      bg: "#f6f6f5",
      sidebar: "#ececeb",
      sidebarActive: "#e0e0de",
      newChatBg: "#ffffff",
      newChatBorder: "#c8c8c5",
      newChatFg: "#111111",
      composerBg: "#ffffff",
      composerBorder: "#cfcfcc",
      sshPillBg: "#e6e7eb",
      sshPillBorder: "#bfc2ca",
      sshPillFg: "#1a1c22",
      inputBg: "#f2f2f0",
      inputFocusBg: "#ffffff",
      inputBorder: "#c2c2be",
      placeholder: "#5e5e5e",
      card: "#ffffff",
      secondary: "#e7e7e5",
      muted: "#efefed",
      border: "#d4d4d1",
      fg: "#141414",
      fgMuted: "#545454",
      accent: "#18181b",
      accentFg: "#ffffff",
    },
    {
      name: "nord-light",
      label: "Nord Light",
      light: true,
      bg: "#eceff4",
      sidebar: "#e2e7f0",
      sidebarActive: "#d3dce9",
      newChatBg: "#f6f8fb",
      newChatBorder: "#b7c4d8",
      newChatFg: "#1e2633",
      composerBg: "#f8fafc",
      composerBorder: "#bcc8da",
      sshPillBg: "#dae3f0",
      sshPillBorder: "#9cb2ce",
      sshPillFg: "#1d2d44",
      inputBg: "#e8edf5",
      inputFocusBg: "#ffffff",
      inputBorder: "#aebcd1",
      placeholder: "#4e5d73",
      card: "#f6f8fb",
      secondary: "#dde4ef",
      muted: "#e5eaf2",
      border: "#c4cedd",
      fg: "#202632",
      fgMuted: "#475569",
      accent: "#3b5f8a",
      accentFg: "#ffffff",
    },
    {
      name: "sepia",
      label: "Sepia",
      light: true,
      bg: "#f4ecdc",
      sidebar: "#eae0cb",
      sidebarActive: "#dfd1b5",
      newChatBg: "#fbf7ee",
      newChatBorder: "#c7b28f",
      newChatFg: "#2a1f15",
      composerBg: "#fcf9f2",
      composerBorder: "#cbb795",
      sshPillBg: "#e7dac1",
      sshPillBorder: "#b89c72",
      sshPillFg: "#382613",
      inputBg: "#f0e6d2",
      inputFocusBg: "#fdfaf3",
      inputBorder: "#bfa883",
      placeholder: "#644f3a",
      card: "#fbf6ec",
      secondary: "#e6dac3",
      muted: "#ede3cf",
      border: "#d1c1a3",
      fg: "#261c13",
      fgMuted: "#5d4935",
      accent: "#7c4d1f",
      accentFg: "#ffffff",
    },
    {
      name: "lavender",
      label: "Lavender",
      light: true,
      bg: "#f3f0fa",
      sidebar: "#eae4f6",
      sidebarActive: "#ddd4f1",
      newChatBg: "#faf8fe",
      newChatBorder: "#bfb0e0",
      newChatFg: "#211738",
      composerBg: "#fbfaff",
      composerBorder: "#c5b7e4",
      sshPillBg: "#e3daf5",
      sshPillBorder: "#a993d9",
      sshPillFg: "#2c1c52",
      inputBg: "#eee9f8",
      inputFocusBg: "#ffffff",
      inputBorder: "#b8a8dc",
      placeholder: "#5c4c80",
      card: "#faf8fe",
      secondary: "#e5ddf4",
      muted: "#ece6f8",
      border: "#cfc3e8",
      fg: "#1f1633",
      fgMuted: "#544575",
      accent: "#5e43a8",
      accentFg: "#ffffff",
    },
    {
      name: "mint",
      label: "Mint",
      light: true,
      bg: "#eef7f2",
      sidebar: "#e2f0e8",
      sidebarActive: "#d0e7da",
      newChatBg: "#f7fcf9",
      newChatBorder: "#a3ceb7",
      newChatFg: "#0f291c",
      composerBg: "#f9fdfb",
      composerBorder: "#add4bf",
      sshPillBg: "#d8eee2",
      sshPillBorder: "#87bea2",
      sshPillFg: "#0f3322",
      inputBg: "#e7f4ed",
      inputFocusBg: "#ffffff",
      inputBorder: "#9bc6af",
      placeholder: "#3f6552",
      card: "#f7fcf9",
      secondary: "#ddeee5",
      muted: "#e6f3ec",
      border: "#badac8",
      fg: "#10281c",
      fgMuted: "#395e4c",
      accent: "#16734b",
      accentFg: "#ffffff",
    },
    {
      name: "peach",
      label: "Peach",
      light: true,
      bg: "#fff3eb",
      sidebar: "#f8e7dc",
      sidebarActive: "#f1d6c5",
      newChatBg: "#fffaf6",
      newChatBorder: "#dfb59c",
      newChatFg: "#331c14",
      composerBg: "#fffbf8",
      composerBorder: "#e3bda6",
      sshPillBg: "#f6dfd0",
      sshPillBorder: "#d29d7d",
      sshPillFg: "#452113",
      inputBg: "#fbede3",
      inputFocusBg: "#ffffff",
      inputBorder: "#dab096",
      placeholder: "#704b3c",
      card: "#fffaf6",
      secondary: "#f5e2d5",
      muted: "#faeae0",
      border: "#e5c5b0",
      fg: "#2e1a13",
      fgMuted: "#6c483a",
      accent: "#b83e18",
      accentFg: "#ffffff",
    },
    {
      name: "dark",
      label: "Dark",
      light: false,
      bg: "#000000",
      sidebar: "#09090b",
      sidebarActive: "#1c1c21",
      newChatBg: "#141418",
      newChatBorder: "#34343d",
      newChatFg: "#f5f5f7",
      composerBg: "#0f0f12",
      composerBorder: "#2d2d35",
      sshPillBg: "#15151a",
      sshPillBorder: "#393944",
      sshPillFg: "#e4e4ec",
      inputBg: "#17171c",
      inputFocusBg: "#1f1f26",
      inputBorder: "#363640",
      placeholder: "#9c9cab",
      card: "#111114",
      secondary: "#1b1b20",
      muted: "#16161b",
      border: "#282830",
      fg: "#f4f4f6",
      fgMuted: "#9d9daa",
      accent: "#f4f4f5",
      accentFg: "#09090b",
    },
    {
      name: "amoled-blue",
      label: "AMOLED Blue",
      light: false,
      bg: "#000000",
      sidebar: "#060912",
      sidebarActive: "#101c36",
      newChatBg: "#0c1730",
      newChatBorder: "#244785",
      newChatFg: "#eef4ff",
      composerBg: "#0a0f1c",
      composerBorder: "#1e3259",
      sshPillBg: "#0b1936",
      sshPillBorder: "#254e94",
      sshPillFg: "#cbe0ff",
      inputBg: "#0f1626",
      inputFocusBg: "#152036",
      inputBorder: "#253d6b",
      placeholder: "#8fa6cf",
      card: "#0a0e18",
      secondary: "#121a2c",
      muted: "#0e1524",
      border: "#1c2a46",
      fg: "#f0f5ff",
      fgMuted: "#91a6cc",
      accent: "#3b82f6",
      accentFg: "#041024",
    },
    {
      name: "blue",
      label: "Blue",
      light: false,
      bg: "#070c18",
      sidebar: "#0a1122",
      sidebarActive: "#162544",
      newChatBg: "#12203d",
      newChatBorder: "#2b4d8a",
      newChatFg: "#edf3ff",
      composerBg: "#0d1629",
      composerBorder: "#233963",
      sshPillBg: "#102140",
      sshPillBorder: "#2f579e",
      sshPillFg: "#cfe1ff",
      inputBg: "#060a14",
      inputFocusBg: "#121e38",
      inputBorder: "#274173",
      placeholder: "#8fa7d1",
      card: "#0e172a",
      secondary: "#16233d",
      muted: "#121d33",
      border: "#203357",
      fg: "#eff4ff",
      fgMuted: "#93a9cf",
      accent: "#5b8cff",
      accentFg: "#061129",
    },
    {
      name: "slate",
      label: "Slate",
      light: false,
      bg: "#0f172a",
      sidebar: "#0b1120",
      sidebarActive: "#1e293b",
      newChatBg: "#1a2538",
      newChatBorder: "#3b4c68",
      newChatFg: "#f1f5f9",
      composerBg: "#152033",
      composerBorder: "#334155",
      sshPillBg: "#19263b",
      sshPillBorder: "#475569",
      sshPillFg: "#dbe6f5",
      inputBg: "#09101f",
      inputFocusBg: "#1c2940",
      inputBorder: "#384963",
      placeholder: "#9aadca",
      card: "#162033",
      secondary: "#1e2b42",
      muted: "#192438",
      border: "#2e3d54",
      fg: "#f1f5f9",
      fgMuted: "#9fb0c7",
      accent: "#94a3b8",
      accentFg: "#0b1120",
    },
    {
      name: "midnight",
      label: "Midnight",
      light: false,
      bg: "#0a0f1e",
      sidebar: "#070b17",
      sidebarActive: "#192242",
      newChatBg: "#151d38",
      newChatBorder: "#36467a",
      newChatFg: "#eef0fc",
      composerBg: "#10172c",
      composerBorder: "#29355c",
      sshPillBg: "#161f3d",
      sshPillBorder: "#3e4e8a",
      sshPillFg: "#d9e0ff",
      inputBg: "#060914",
      inputFocusBg: "#151f3b",
      inputBorder: "#31406e",
      placeholder: "#97a3cc",
      card: "#11182e",
      secondary: "#192340",
      muted: "#141d36",
      border: "#263257",
      fg: "#edf0fa",
      fgMuted: "#9aa5c9",
      accent: "#c7d2fe",
      accentFg: "#0e1530",
    },
    {
      name: "catppuccin",
      label: "Catppuccin Mocha",
      light: false,
      bg: "#1e1e2e",
      sidebar: "#181825",
      sidebarActive: "#313244",
      newChatBg: "#2a273d",
      newChatBorder: "#594c7a",
      newChatFg: "#edf0fc",
      composerBg: "#242436",
      composerBorder: "#45475a",
      sshPillBg: "#29263c",
      sshPillBorder: "#64538c",
      sshPillFg: "#e4d4ff",
      inputBg: "#13131f",
      inputFocusBg: "#2a2b3d",
      inputBorder: "#4d4f66",
      placeholder: "#a7b0cf",
      card: "#252537",
      secondary: "#313244",
      muted: "#2b2b3d",
      border: "#414357",
      fg: "#e6ebfa",
      fgMuted: "#adb5d1",
      accent: "#cba6f7",
      accentFg: "#181326",
    },
    {
      name: "dracula",
      label: "Dracula",
      light: false,
      bg: "#21222c",
      sidebar: "#191a22",
      sidebarActive: "#343746",
      newChatBg: "#2e2a42",
      newChatBorder: "#61508a",
      newChatFg: "#f8f8f2",
      composerBg: "#282a36",
      composerBorder: "#44475a",
      sshPillBg: "#2d2842",
      sshPillBorder: "#6b579c",
      sshPillFg: "#e5d4ff",
      inputBg: "#15161e",
      inputFocusBg: "#2e3140",
      inputBorder: "#50546b",
      placeholder: "#b0b8d4",
      card: "#282a36",
      secondary: "#343746",
      muted: "#2e303e",
      border: "#44475a",
      fg: "#f8f8f2",
      fgMuted: "#b6bed6",
      accent: "#bd93f9",
      accentFg: "#191326",
    },
    {
      name: "gruvbox",
      label: "Gruvbox",
      light: false,
      bg: "#242424",
      sidebar: "#1d2021",
      sidebarActive: "#3c3836",
      newChatBg: "#362f26",
      newChatBorder: "#7a633c",
      newChatFg: "#fbf1c7",
      composerBg: "#2c2a29",
      composerBorder: "#504945",
      sshPillBg: "#382f22",
      sshPillBorder: "#876b36",
      sshPillFg: "#fce5a8",
      inputBg: "#181a1b",
      inputFocusBg: "#33302d",
      inputBorder: "#5e5550",
      placeholder: "#baa991",
      card: "#2c2a29",
      secondary: "#3c3836",
      muted: "#33302e",
      border: "#504945",
      fg: "#f2e5bc",
      fgMuted: "#bfb29b",
      accent: "#fabd2f",
      accentFg: "#1d1a14",
    },
    {
      name: "tokyo-night",
      label: "Tokyo Night",
      light: false,
      bg: "#1a1b26",
      sidebar: "#16161e",
      sidebarActive: "#282e44",
      newChatBg: "#222940",
      newChatBorder: "#42588c",
      newChatFg: "#e6ecff",
      composerBg: "#202230",
      composerBorder: "#3b4261",
      sshPillBg: "#202a45",
      sshPillBorder: "#45609e",
      sshPillFg: "#cfe0ff",
      inputBg: "#12131c",
      inputFocusBg: "#25283b",
      inputBorder: "#424a6e",
      placeholder: "#9eaad4",
      card: "#212333",
      secondary: "#292e42",
      muted: "#24283b",
      border: "#383f5c",
      fg: "#dce4ff",
      fgMuted: "#a4b0d6",
      accent: "#7aa2f7",
      accentFg: "#0f1526",
    },
    {
      name: "rose-pine",
      label: "Rose Pine",
      light: false,
      bg: "#191724",
      sidebar: "#14121d",
      sidebarActive: "#2c283e",
      newChatBg: "#2a2334",
      newChatBorder: "#664d5d",
      newChatFg: "#f2eefa",
      composerBg: "#201d2e",
      composerBorder: "#403d52",
      sshPillBg: "#2d2332",
      sshPillBorder: "#755464",
      sshPillFg: "#f5d7d6",
      inputBg: "#110f1a",
      inputFocusBg: "#272438",
      inputBorder: "#4a4561",
      placeholder: "#aba5c4",
      card: "#211e30",
      secondary: "#2a273f",
      muted: "#26233a",
      border: "#3e3a52",
      fg: "#ebe8f7",
      fgMuted: "#afa9c7",
      accent: "#ebbcba",
      accentFg: "#1f1419",
    },
    {
      name: "custom",
      label: "Custom",
      light: false,
      bg: "#0b0b10",
      sidebar: "#07070b",
      sidebarActive: "#1d1a29",
      newChatBg: "#181524",
      newChatBorder: "#3f335c",
      newChatFg: "#f2effa",
      composerBg: "#12121a",
      composerBorder: "#2d2d3d",
      sshPillBg: "#191529",
      sshPillBorder: "#4a3973",
      sshPillFg: "#e2d4ff",
      inputBg: "#161620",
      inputFocusBg: "#1e1e2b",
      inputBorder: "#36364a",
      placeholder: "#9c9cb5",
      card: "#13131b",
      secondary: "#1d1d29",
      muted: "#181822",
      border: "#2b2b3a",
      fg: "#f2f2f7",
      fgMuted: "#a0a0b5",
      accent: "#9333ea",
      accentFg: "#ffffff",
    },
  ];

  // Include `background` alias on every preset for compatibility with callers reading `preset.background`.
  const THEME_PRESETS = RAW_PRESETS.map((p) =>
    Object.freeze(Object.assign({}, p, { background: p.bg }))
  );

  const PRESET_ALIASES = Object.freeze({
    nordlight: "nord-light",
    tokyo: "tokyo-night",
    mocha: "catppuccin",
    rosepine: "rose-pine",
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
    const bg = normalizeHex(customBg, "#0b0b10");
    const accent = normalizeHex(customAccent, "#9333ea");
    const light = isLightHex(bg);
    const fg = light ? "#121318" : "#f3f4f8";
    const fgMuted = light ? mixHex(fg, bg, 0.72) : mixHex(fg, bg, 0.7);
    const sidebar = light ? mixHex(bg, "#000000", 0.94) : mixHex(bg, "#000000", 0.72);
    const card = light ? mixHex(bg, "#ffffff", 0.35) : mixHex(bg, "#ffffff", 0.94);
    const secondary = light ? mixHex(bg, "#000000", 0.91) : mixHex(bg, "#ffffff", 0.89);
    const muted = light ? mixHex(bg, "#000000", 0.95) : mixHex(bg, "#ffffff", 0.92);
    const sidebarActive = light ? mixHex(accent, bg, 0.14) : mixHex(accent, bg, 0.18);
    const composerBg = light ? mixHex(bg, "#ffffff", 0.25) : mixHex(bg, "#ffffff", 0.95);
    const inputBg = light ? mixHex(bg, "#000000", 0.96) : mixHex(bg, "#ffffff", 0.91);
    const inputFocusBg = light ? "#ffffff" : mixHex(bg, "#ffffff", 0.87);
    const border = light ? mixHex(fg, bg, 0.22) : mixHex(fg, bg, 0.2);
    const inputBorder = light ? mixHex(fg, bg, 0.28) : mixHex(fg, bg, 0.26);
    const composerBorder = light ? mixHex(fg, bg, 0.26) : mixHex(fg, bg, 0.24);
    const placeholder = light ? mixHex(fg, inputBg, 0.68) : mixHex(fg, inputFocusBg, 0.68);
    const newChatBg = light ? mixHex(accent, "#ffffff", 0.1) : mixHex(accent, bg, 0.16);
    const newChatBorder = light ? mixHex(accent, bg, 0.35) : mixHex(accent, bg, 0.4);
    const newChatFg = pickContrastFg(newChatBg, "#121318", "#f3f4f8");
    const sshPillBg = light ? mixHex(accent, bg, 0.16) : mixHex(accent, bg, 0.2);
    const sshPillBorder = light ? mixHex(accent, bg, 0.42) : mixHex(accent, bg, 0.46);
    const sshPillFg = pickContrastFg(sshPillBg, "#121318", "#f3f4f8");
    const accentFg = pickContrastFg(accent, "#111318", "#ffffff");

    return {
      name: "custom",
      label: "Custom",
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

  function resolveThemeTokens(presetOrName, customOpts) {
    const preset = resolvePreset(presetOrName);
    const opts = customOpts && typeof customOpts === "object" ? customOpts : {};
    if (preset.name === "custom" && (opts.customBg || opts.customAccent)) {
      return deriveCustomTokens(
        opts.customBg || preset.bg,
        opts.customAccent || preset.accent
      );
    }
    return preset;
  }

  function buildThemeCss(presetOrName, customOpts) {
    const t = resolveThemeTokens(presetOrName, customOpts);
    const glassBg = hexToRgba(t.card, t.light ? 0.78 : 0.74);
    const trackBg = hexToRgba(t.fg, 0.28);
    const dividerBg = hexToRgba(t.fg, t.light ? 0.14 : 0.13);
    const accentHover = mixHex(t.accent, t.bg, t.light ? 0.14 : 0.22);
    const linkColor =
      contrastRatio(t.accent, t.bg) >= 4.5
        ? t.accent
        : mixHex(t.accent, t.fg, 0.5);

    return `
:root, html.agy-custom-theme-active {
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

  --glass: ${glassBg} !important;
  --glass-border: ${t.border} !important;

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

html.agy-custom-theme-active [data-agy-role="new-chat"],
html.agy-custom-theme-active button[aria-label*="New Conversation" i],
html.agy-custom-theme-active button[title*="New Conversation" i] {
  background-color: ${t.newChatBg} !important;
  border-color: ${t.newChatBorder} !important;
  color: ${t.newChatFg} !important;
}

html.agy-custom-theme-active [data-agy-role="ssh-pill"],
html.agy-custom-theme-active [aria-label*="SSH:" i],
html.agy-custom-theme-active [title*="SSH:" i] {
  background-color: ${t.sshPillBg} !important;
  border-color: ${t.sshPillBorder} !important;
  color: ${t.sshPillFg} !important;
}

html.agy-custom-theme-active [data-agy-role="composer"],
html.agy-custom-theme-active [data-testid="chat-composer"] {
  background-color: ${t.composerBg} !important;
  border-color: ${t.composerBorder} !important;
  color: ${t.fg} !important;
}

html.agy-custom-theme-active input[type="search"],
html.agy-custom-theme-active [role="searchbox"],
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
