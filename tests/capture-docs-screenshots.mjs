#!/usr/bin/env node
/**
 * Capture genuine Antigravity 2.41.3 IDE screenshots for Fracital/agentic-patches
 * README.md using headless Brave + CDP against the live local language server.
 *
 * Uses safe demo emails in the Account Pool UI stub so zero real emails or
 * credentials are ever captured in published screenshots.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

const REPO_ROOT = "/home/dev/src/agentic-patches";
const PATCH_DIR = path.join(REPO_ROOT, "patches", "antigravity");
const OUT_DIR = path.join(REPO_ROOT, "docs", "screenshots");
const CACHE_DIR = path.join(os.homedir(), ".cache", "agy-real-docs-shots");
const PROFILE_DIR = path.join(CACHE_DIR, "brave-profile");
const BRAVE_BIN = "/usr/local/bin/brave-browser";
const DAEMON_DIR = path.join(os.homedir(), ".gemini", "antigravity", "daemon");

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
fs.mkdirSync(PROFILE_DIR, { recursive: true });

function discoverDaemon() {
  const candidates = [];
  if (fs.existsSync(DAEMON_DIR)) {
    for (const ent of fs.readdirSync(DAEMON_DIR)) {
      if (!(ent.startsWith("hub_") || ent.startsWith("ls_")) || !ent.endsWith(".json")) continue;
      const full = path.join(DAEMON_DIR, ent);
      try {
        const info = JSON.parse(fs.readFileSync(full, "utf8"));
        const port = info.httpPort || info.http_port;
        const csrf = info.csrfToken || info.csrf_token;
        if (!info.pid || !port || !csrf) continue;
        try { process.kill(Number(info.pid), 0); } catch (e) { if (e?.code !== "EPERM") continue; }
        const st = fs.statSync(full);
        candidates.push({ mtimeMs: st.mtimeMs, addr: `127.0.0.1:${port}`, csrf: String(csrf) });
      } catch {}
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (candidates.length === 0) {
    throw new Error("No live Antigravity daemon JSON found under ~/.gemini/antigravity/daemon");
  }
  return candidates[0];
}

async function mintBootstrapToken(addr, csrf) {
  const res = await fetch(`http://${addr}/auth/mint`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-codeium-csrf-token": csrf,
      "x-antigravity-csrf-token": csrf,
    },
    body: "{}",
  });
  if (!res.ok) throw new Error(`/auth/mint returned HTTP ${res.status}`);
  const data = await res.json();
  const tok = data.bootstrapToken || data.token;
  if (!tok) throw new Error("/auth/mint response missing bootstrapToken");
  return tok;
}

const liveCss = fs.readFileSync(path.join(PATCH_DIR, "live.css"), "utf8");
const themePresetsJs = fs.readFileSync(path.join(PATCH_DIR, "themePresets.js"), "utf8");
const backgroundsJs = fs.readFileSync(path.join(PATCH_DIR, "backgrounds.js"), "utf8");
const tabStripJs = fs.readFileSync(path.join(PATCH_DIR, "tabStrip.js"), "utf8");
const multiMonitorUiJs = fs.readFileSync(path.join(PATCH_DIR, "multiMonitorUi.js"), "utf8");
const liveJs = fs.readFileSync(path.join(PATCH_DIR, "live.js"), "utf8");
const avatarB64 = fs.readFileSync(path.join(PATCH_DIR, "avatar.png")).toString("base64");
const avatarUrl = `data:image/png;base64,${avatarB64}`;

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForJson(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }
  async screenshot(outPath) {
    await sleep(450);
    const res = await this.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(outPath, Buffer.from(res.data, "base64"));
    const stat = fs.statSync(outPath);
    console.log(`captured ${path.basename(outPath)} (${stat.size} bytes)`);
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const daemon = discoverDaemon();
const bootstrapToken = await mintBootstrapToken(daemon.addr, daemon.csrf);
const ideUrl = `http://${daemon.addr}/#t=${encodeURIComponent(bootstrapToken)}`;

const debugPort = 19333 + Math.floor(Math.random() * 400);
const brave = spawn(
  BRAVE_BIN,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader-webgl",
    "--enable-unsafe-swiftshader",
    "--disable-dev-shm-usage",
    `--user-data-dir=${PROFILE_DIR}`,
    `--remote-debugging-port=${debugPort}`,
    "--window-size=1440,900",
    ideUrl,
  ],
  { stdio: "ignore" }
);

let cdp;
try {
  const targets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
  const pageTarget = targets.find((t) => t.type === "page") || targets[0];
  cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });

  // Wait for the real Antigravity React IDE to finish mounting.
  for (let i = 0; i < 40; i += 1) {
    const ready = await cdp.eval(`document.querySelectorAll("button").length >= 10 && /new conversation/i.test(document.body.innerText || "")`);
    if (ready) break;
    await sleep(300);
  }
  await sleep(600);

  // Install safe non-PII demo bridges for Account Pool & Multi-Monitor state.
  await cdp.eval(`(() => {
    const avatarUrl = ${JSON.stringify(avatarUrl)};
    const mockStatus = {
      configured: true,
      mode: "local",
      activeProfile: "work-primary",
      activeEmail: "work@example.com",
      activePlan: "Ultra",
      autoSwitch: true,
      profiles: [
        { name: "work-primary", email: "work@example.com", nickname: "Main Work", plan: "Ultra", inPool: true, active: true, enabled: true, hasCredentials: true, hasToken: true },
        { name: "work-burst", email: "burst@example.com", nickname: "Burst Pool", plan: "Ultra", inPool: true, active: false, enabled: true, hasCredentials: true, hasToken: true },
        { name: "personal-pro", email: "personal@example.com", nickname: "Personal", plan: "Pro", inPool: true, active: false, enabled: true, hasCredentials: true, hasToken: true },
        { name: "sandbox-free", email: "sandbox@example.com", nickname: "Sandbox", plan: "Free", inPool: false, active: false, enabled: false, hasCredentials: true, hasToken: true },
      ],
    };
    const mkAcct = (name, gh, gw, ch, cw) => ({
      name,
      groups: [
        { displayName: "Gemini", buckets: [
          { window: "5h", remainingFraction: gh, resetTime: new Date(Date.now() + 10800000).toISOString() },
          { window: "weekly", remainingFraction: gw, resetTime: new Date(Date.now() + 345600000).toISOString() },
        ] },
        { displayName: "Claude", buckets: [
          { window: "5h", remainingFraction: ch, resetTime: new Date(Date.now() + 10800000).toISOString() },
          { window: "weekly", remainingFraction: cw, resetTime: new Date(Date.now() + 345600000).toISOString() },
        ] },
      ],
    });
    const mockUsage = {
      accounts: [
        mkAcct("work-primary", 0.88, 0.72, 0.94, 0.66),
        mkAcct("work-burst", 1.0, 0.91, 1.0, 0.84),
        mkAcct("personal-pro", 0.61, 0.49, 0.77, 0.58),
        mkAcct("sandbox-free", 0.14, 0.08, 0.05, 0.04),
      ],
    };
    window.__SHOT_MM_STATE__ = {
      windowRole: "primary",
      config: {
        enabled: true,
        workflowMode: "active-vs-inactive",
        primaryDisplayId: "disp-1",
        secondaryDisplayId: "disp-2",
        activeMonitor: "primary",
        splitRatio: 0.5,
        rearrangeOnChat: true,
        rearrangeOnIdle: true,
        idleDemoteDelaySec: 45,
        pinFocusedToActive: true,
        hideSecondarySidebar: true,
        taskbarAware: true,
        windowMarginPx: 6,
        allowSingleMonitorSplit: true,
        syncCloseMerge: true,
        autoEnableOnStartup: false,
      },
      displays: [
        { id: "disp-1", label: "Display 1 (Primary)", bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: { x: 0, y: 0, width: 2560, height: 1392 }, isPrimary: true },
        { id: "disp-2", label: "Display 2 (Side)", bounds: { x: 2560, y: 0, width: 1920, height: 1080 }, workArea: { x: 2560, y: 0, width: 1920, height: 1036 }, isPrimary: false },
      ],
      allIds: ["c-infra-1", "c-hw-1", "c-ap-1", "c-infra-2", "c-hw-2", "c-ap-2"],
      primaryIds: ["c-infra-1", "c-hw-1", "c-ap-1"],
      secondaryIds: ["c-infra-2", "c-hw-2", "c-ap-2"],
      activeIds: ["c-infra-1", "c-hw-1", "c-ap-1"],
      inactiveIds: ["c-infra-2", "c-hw-2", "c-ap-2"],
      panes: [
        { id: "c-infra-1", title: "Edge & Mullvad Gateway", runState: "RUN_STATE_RUNNING", monitor: "primary", status: "running", pinnedSide: "primary" },
        { id: "c-hw-1", title: "BYOD Router Tests", runState: "RUN_STATE_RUNNING", monitor: "primary", status: "running", pinnedSide: null },
        { id: "c-ap-1", title: "Multi-Monitor Bridge", runState: "RUN_STATE_RUNNING", monitor: "primary", status: "running", pinnedSide: null },
        { id: "c-infra-2", title: "Proxmox RGB Tags", runState: "RUN_STATE_IDLE", monitor: "secondary", status: "idle", pinnedSide: null },
        { id: "c-hw-2", title: "RBAC Domain Ownership", runState: "RUN_STATE_IDLE", monitor: "secondary", status: "idle", pinnedSide: null },
        { id: "c-ap-2", title: "Browser Tab Strip UI", runState: "RUN_STATE_IDLE", monitor: "secondary", status: "idle", pinnedSide: "secondary" },
      ],
    };
    window.agyAccountBridge = {
      getStatus: async () => mockStatus,
      getUsage: async () => mockUsage,
      getConfig: async () => ({
        identity: { displayName: "Darcy Reed", maskNativeIdentity: true },
        accountPlans: { "work-primary": "Ultra", "work-burst": "Ultra", "personal-pro": "Pro", "sandbox-free": "Free" },
        accountNicknames: { "work-primary": "Main Work", "work-burst": "Burst Pool", "personal-pro": "Personal", "sandbox-free": "Sandbox" },
        mods: { accountSwitcher: true, neonModelLock: true, darcyIdentity: true, customTheme: true, snowEffect: true, onboardingBypass: true, instantSettings: true, multiMonitor: true, browserTabBar: true },
      }),
      saveConfig: async (p) => p,
      getIdentity: async () => ({ displayName: "Darcy Reed", avatarUrl, plan: "Ultra" }),
      setAutoSwitch: async () => mockStatus,
      setNickname: async () => mockStatus,
      onStateChange: () => () => {},
    };
    window.agyMultiMonitorBridge = {
      getState: async () => window.__SHOT_MM_STATE__,
      setEnabled: async (enabled) => { window.__SHOT_MM_STATE__.config.enabled = enabled; return window.__SHOT_MM_STATE__; },
      updateConfig: async (p) => { Object.assign(window.__SHOT_MM_STATE__.config, p); return window.__SHOT_MM_STATE__; },
      swapMonitors: async () => window.__SHOT_MM_STATE__,
      resnapWindows: async () => window.__SHOT_MM_STATE__,
      reportActivity: async () => window.__SHOT_MM_STATE__,
      reportWindowPanes: async () => window.__SHOT_MM_STATE__,
      pinConversation: async () => window.__SHOT_MM_STATE__,
      moveConversation: async () => window.__SHOT_MM_STATE__,
      rebalanceNow: async () => window.__SHOT_MM_STATE__,
      onStateChange: () => () => {},
      onApplyPanes: () => () => {},
    };
    const s = document.createElement("style");
    s.textContent = ${JSON.stringify(liveCss)};
    document.head.appendChild(s);
    return true;
  })()`);

  // Inject real patch scripts directly into the live Antigravity 2.41.3 IDE.
  await cdp.eval(themePresetsJs);
  await cdp.eval(backgroundsJs);
  await cdp.eval(tabStripJs);
  await cdp.eval(multiMonitorUiJs);
  await cdp.eval(liveJs);
  await sleep(1000);

  // Also click a real recent conversation? Check if we can inspect real IDE layout cleanly.
  const domStats = await cdp.eval(`JSON.stringify({
    hasTabStrip: Boolean(document.getElementById("agy-browser-tabstrip")),
    nativeSidebarCount: document.querySelectorAll("aside, nav, [data-testid*=sidebar i]").length,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    rootWidth: document.documentElement.clientWidth,
  })`);
  console.log("LIVE IDE DOM STATS:", domStats);

  // Configure realistic demo folder groups + tabs inside the real IDE's browser tab bar.
  await cdp.eval(`(() => {
    const avatarUrl = ${JSON.stringify(avatarUrl)};
    const demoTabs = [
      { id: "c-infra-1", title: "Mullvad Gateway", running: true, active: true, folderName: "infra", groupId: "infra" },
      { id: "c-infra-2", title: "Proxmox RGB Tags", running: false, active: false, folderName: "infra", groupId: "infra" },
      { id: "c-hw-1", title: "BYOD Router Tests", running: true, active: false, folderName: "holyWisp", groupId: "holywisp" },
      { id: "c-hw-2", title: "RBAC Ownership", running: false, active: false, folderName: "holyWisp", groupId: "holywisp" },
      { id: "c-ap-1", title: "Multi-Monitor", running: true, active: false, folderName: "agentic-patches", groupId: "agentic-patches" },
      { id: "c-ap-2", title: "Tab Strip UI", running: false, active: false, folderName: "agentic-patches", groupId: "agentic-patches" },
    ];
    const demoGroups = {
      infra: { id: "infra", name: "infra", folderPath: "~/src/infra", color: "blue", collapsed: false },
      holywisp: { id: "holywisp", name: "holyWisp", folderPath: "~/src/holyWisp", color: "green", collapsed: false },
      "agentic-patches": { id: "agentic-patches", name: "agentic-patches", folderPath: "~/src/agentic-patches", color: "pink", collapsed: false },
    };
    window.__agyTabStrip.setDataOverride({
      tabs: demoTabs,
      groups: demoGroups,
      profile: { displayName: "Darcy Reed", planLabel: "Ultra", avatarUrl },
      multiMonitor: { enabled: true, paneAssignments: { "c-infra-1": "primary", "c-hw-1": "primary", "c-ap-1": "primary", "c-infra-2": "secondary", "c-hw-2": "secondary", "c-ap-2": "secondary" } },
    });
    window.__agyTabStrip.setState({
      position: "top",
      visible: true,
      pinnedIds: ["c-infra-1"],
      tabOrder: demoTabs.map((t) => t.id),
      groups: demoGroups,
      tabGroupMap: Object.fromEntries(demoTabs.map((t) => [t.id, t.groupId])),
    });
    window.__agyTabStrip.mount();
    window.__agyTabStrip.refresh();
    window.__agyMultiMonitorUi.setStateOverride(window.__SHOT_MM_STATE__);
    return true;
  })()`);

  // Dismiss any promo toast so the full real composer stays clearly visible.
  await cdp.eval(`(() => {
    for (const b of document.querySelectorAll("button")) {
      if (/^dismiss$/i.test((b.textContent || "").trim())) b.click();
    }
    return true;
  })()`);
  await sleep(250);

  // Shot 1: Real Antigravity 2.41.3 IDE + Top Browser Tab Bar
  await cdp.screenshot(path.join(OUT_DIR, "browser-tabs-top.png"));

  // Shot 2: Real Antigravity 2.41.3 IDE + Vertical Sidebar Right + Right-Click Context Menu
  await cdp.eval(`(() => {
    window.__agyTabStrip.setPosition("right");
    window.__agyTabStrip.refresh();
    window.__agyTabStrip.openContextMenu({ x: 890, y: 110, targetType: "tab", convId: "c-ap-1", groupId: "agentic-patches" });
    return true;
  })()`);
  await cdp.screenshot(path.join(OUT_DIR, "sidebar-reposition-menu.png"));

  // Shot 3: Real Antigravity 2.41.3 Native Settings Dialog -> Multi-Monitor Tab
  await cdp.eval(`(() => {
    window.__agyTabStrip.closeContextMenu();
    window.__agyTabStrip.setPosition("top");
    window.__agyTabStrip.refresh();
    const btns = [...document.querySelectorAll("button, a, [role='button']")];
    const settingsBtn = btns.find((el) => !el.closest("#agy-browser-tabstrip") && (/^settings$/i.test((el.textContent || "").trim()) || /^settings$/i.test((el.getAttribute("aria-label") || "").trim())));
    if (settingsBtn) settingsBtn.click();
    return Boolean(settingsBtn);
  })()`);
  await sleep(600);
  const clickedMm = await cdp.eval(`(() => {
    const tab = document.getElementById("agy-settings-tab-multimonitor");
    if (tab) { tab.click(); return true; }
    return false;
  })()`);
  console.log("Clicked real injected Multi-Monitor Settings tab:", clickedMm);
  await sleep(450);
  await cdp.screenshot(path.join(OUT_DIR, "multi-monitor-settings.png"));

  // Shot 4: Real Antigravity 2.41.3 IDE + Account Pool Dropdown (Plan column + usage rings + demo handles)
  await cdp.eval(`(() => {
    // Close Settings modal
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return true;
  })()`);
  await sleep(300);
  await cdp.eval(`(() => {
    const chip = document.querySelector(".agy-tabstrip-profile");
    if (chip) chip.click();
    return Boolean(chip);
  })()`);
  await sleep(400);
  await cdp.screenshot(path.join(OUT_DIR, "account-pool-and-themes.png"));
} finally {
  if (cdp) cdp.close();
  brave.kill("SIGTERM");
  fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
}
