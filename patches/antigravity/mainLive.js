"use strict";

function extractSafeHubPath(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      return null;
    }
    const pathname = parsed.pathname || "/";
    if (pathname.startsWith("/onboarding")) {
      return null;
    }
    return `${pathname}${parsed.search || ""}`;
  } catch {
    return null;
  }
}

function toggleTray(ctx) {
  const utilsMod = ctx?.utilsMod;
  const lsMod = ctx?.lsMod;
  const app = ctx?.app;
  if (!utilsMod || !lsMod) return;
  const wins = (utilsMod.getHubWindows?.() || []).filter((w) => w && !w.isDestroyed?.());
  if (wins.length > 0) {
    for (const w of wins) {
      try {
        w.close();
      } catch {}
    }
    return;
  }
  const port = typeof lsMod.getLsPort === "function" ? lsMod.getLsPort() : 0;
  utilsMod.showOrCreateWindow?.(port);
  try {
    app?.focus?.({ steal: true });
  } catch {}
}

function buildTrayActions(ctx) {
  const app = ctx?.app;
  const appName = typeof app?.getName === "function" ? app.getName() : "Antigravity";
  return [
    {
      id: "running-agents",
      label: "No agents running",
      enabled: false,
    },
    { type: "separator" },
    {
      label: `Toggle ${appName}`,
      click: () => toggleTray(ctx),
    },
    {
      label: "Quit",
      click: () => {
        // Triggers 'before-quit' to run graceful cleanup without confirmation.
        app?.quit?.();
      },
    },
  ];
}

function rebuildTray(ctx) {
  const trayMod = ctx?.trayMod;
  if (!trayMod || typeof trayMod.createTray !== "function") return false;
  trayMod.createTray(buildTrayActions(ctx), () => toggleTray(ctx));
  return true;
}

module.exports = {
  extractSafeHubPath,
  toggleTray,
  buildTrayActions,
  rebuildTray,
};
