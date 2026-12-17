"use strict";

let lastRawUrl = "";
let lastSafeHubPath = null;

function isLoopbackUrlPrefix(rawUrl) {
  const len = rawUrl.length;
  if (len < 16) return false;
  const head = rawUrl.slice(0, 20).toLowerCase();
  return (
    head.startsWith("http://127.0.0.1") ||
    head.startsWith("http://localhost") ||
    head.startsWith("https://127.0.0.1") ||
    head.startsWith("https://localhost")
  );
}

function extractSafeHubPath(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return null;
  if (rawUrl === lastRawUrl) return lastSafeHubPath;
  if (!isLoopbackUrlPrefix(rawUrl)) {
    lastRawUrl = rawUrl;
    lastSafeHubPath = null;
    return null;
  }
  let result = null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
      const pathname = parsed.pathname || "/";
      if (!pathname.startsWith("/onboarding")) {
        result = `${pathname}${parsed.search || ""}`;
      }
    }
  } catch {
    result = null;
  }
  lastRawUrl = rawUrl;
  lastSafeHubPath = result;
  return result;
}

function toggleTray(ctx) {
  const utilsMod = ctx?.utilsMod;
  const lsMod = ctx?.lsMod;
  const app = ctx?.app;
  if (!utilsMod || !lsMod) return;
  const rawWins = utilsMod.getHubWindows?.();
  let closedAny = false;
  if (Array.isArray(rawWins)) {
    for (let i = 0; i < rawWins.length; i += 1) {
      const w = rawWins[i];
      if (!w || w.isDestroyed?.()) continue;
      closedAny = true;
      try {
        w.close();
      } catch {}
    }
  }
  if (closedAny) return;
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
