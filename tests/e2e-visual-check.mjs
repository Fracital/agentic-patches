#!/usr/bin/env node
/**
 * Real headless Brave E2E visual verification for Antigravity 2.0 patches
 * (live.css, backgrounds.js, live.js) with SwiftShader WebGL.
 *
 * Uses ~/.cache/agy-e2e-visual (never /tmp) for browser profile and temp state.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import zlib from "node:zlib";
import { spawn } from "node:child_process";

const PATCH_DIR = "/home/dev/src/agentic-patches/patches/antigravity";
const CACHE_DIR = path.join(os.homedir(), ".cache", "agy-e2e-visual");
const PROFILE_DIR = path.join(CACHE_DIR, "brave-profile");
const SCREENSHOT_DIR = "/home/dev/.gemini/antigravity/brain/cc2d7e88-3b3b-467b-84ff-d5587c44944c";
const DARK_SHOT_PATH = path.join(SCREENSHOT_DIR, "e2e-dark-shader.png");
const LIGHT_SHOT_PATH = path.join(SCREENSHOT_DIR, "e2e-light-theme.png");
const BRAVE_BIN = "/usr/local/bin/brave-browser";

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
fs.mkdirSync(PROFILE_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

// ---- Pure-JS PNG decoder for actual screenshot pixel verification ----
function decodePng(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error("Not a valid PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const pixels = Buffer.alloc(width * height * 4);

  function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  }

  let prevRow = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const curRow = Buffer.alloc(stride);
    for (let i = 0; i < stride; i += 1) {
      const x = raw[rowStart + 1 + i];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      let val = x;
      if (filter === 1) val = (x + a) & 0xff;
      else if (filter === 2) val = (x + b) & 0xff;
      else if (filter === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (x + paeth(a, b, c)) & 0xff;
      curRow[i] = val;
    }
    for (let x = 0; x < width; x += 1) {
      const si = x * bpp;
      const di = (y * width + x) * 4;
      pixels[di] = curRow[si];
      pixels[di + 1] = curRow[si + 1];
      pixels[di + 2] = curRow[si + 2];
      pixels[di + 3] = bpp === 4 ? curRow[si + 3] : 255;
    }
    prevRow = curRow;
  }
  return { width, height, pixels };
}

function sampleRegionStats(png, x0, y0, x1, y1) {
  const sx0 = Math.max(0, Math.min(png.width - 1, Math.floor(x0)));
  const sy0 = Math.max(0, Math.min(png.height - 1, Math.floor(y0)));
  const sx1 = Math.max(sx0 + 1, Math.min(png.width, Math.floor(x1)));
  const sy1 = Math.max(sy0 + 1, Math.min(png.height, Math.floor(y1)));
  let count = 0;
  let nonBlack = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let maxLum = 0;
  const samples = [];
  const stepX = Math.max(1, Math.floor((sx1 - sx0) / 16));
  const stepY = Math.max(1, Math.floor((sy1 - sy0) / 16));
  for (let y = sy0; y < sy1; y += stepY) {
    for (let x = sx0; x < sx1; x += stepX) {
      const idx = (y * png.width + x) * 4;
      const r = png.pixels[idx];
      const g = png.pixels[idx + 1];
      const b = png.pixels[idx + 2];
      const a = png.pixels[idx + 3];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > maxLum) maxLum = lum;
      if (r > 18 || g > 18 || b > 18) nonBlack += 1;
      sumR += r;
      sumG += g;
      sumB += b;
      count += 1;
      if (samples.length < 6) samples.push([r, g, b, a]);
    }
  }
  return {
    count,
    nonBlack,
    nonBlackPct: count ? Math.round((nonBlack / count) * 1000) / 10 : 0,
    avgRgb: count ? [Math.round(sumR / count), Math.round(sumG / count), Math.round(sumB / count)] : [0, 0, 0],
    maxLum: Math.round(maxLum * 10) / 10,
    samples,
  };
}

function diffRegions(pngA, pngB, x0, y0, x1, y1) {
  const sx0 = Math.max(0, Math.floor(x0));
  const sy0 = Math.max(0, Math.floor(y0));
  const sx1 = Math.min(pngA.width, pngB.width, Math.floor(x1));
  const sy1 = Math.min(pngA.height, pngB.height, Math.floor(y1));
  let total = 0;
  let changed = 0;
  let sumDelta = 0;
  for (let y = sy0; y < sy1; y += 4) {
    for (let x = sx0; x < sx1; x += 4) {
      const i = (y * pngA.width + x) * 4;
      const d =
        Math.abs(pngA.pixels[i] - pngB.pixels[i]) +
        Math.abs(pngA.pixels[i + 1] - pngB.pixels[i + 1]) +
        Math.abs(pngA.pixels[i + 2] - pngB.pixels[i + 2]);
      total += 1;
      sumDelta += d;
      if (d >= 3) changed += 1;
    }
  }
  return {
    total,
    changed,
    changedPct: total ? Math.round((changed / total) * 1000) / 10 : 0,
    avgDelta: total ? Math.round((sumDelta / total) * 100) / 100 : 0,
  };
}

// ---- WCAG 2.1 contrast calculation ----
function parseCssColor(str) {
  const s = String(str || "");
  const rgb = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: rgb[4] === undefined ? 1 : Number(rgb[4]),
    };
  }
  const srgb = s.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/i);
  if (srgb) {
    return {
      r: Math.round(Number(srgb[1]) * 255),
      g: Math.round(Number(srgb[2]) * 255),
      b: Math.round(Number(srgb[3]) * 255),
      a: srgb[4] === undefined ? 1 : Number(srgb[4]),
    };
  }
  return null;
}

function relLuminance({ r, g, b }) {
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function wcagContrast(fg, bg) {
  const l1 = relLuminance(fg);
  const l2 = relLuminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

// ---- Realistic Antigravity 2.0 HTML Harness ----
const HARNESS_HTML = `<!DOCTYPE html>
<html lang="en" style="--bg-primary:#070708; --bg-secondary:#14151a; --text-primary:#f1f3f5;">
<head>
  <meta charset="utf-8" />
  <title>Antigravity 2.0 E2E Visual Harness</title>
  <style>
    :root {
      --background: var(--bg-primary, #070708);
      --foreground: var(--text-primary, #f1f3f5);
      --card: var(--bg-secondary, #14151a);
      --popover: var(--bg-secondary, #14151a);
      --border: rgba(255, 255, 255, 0.12);
      --muted-foreground: #9aa0a6;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg-primary);
      color: var(--text-primary);
    }
    #root {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      background: var(--bg-primary);
      color: var(--text-primary);
    }
    .app-shell {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--bg-primary);
    }
    .titlebar {
      height: 40px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 16px;
      background: var(--bg-secondary);
      border-bottom: 1px solid var(--border);
      color: var(--text-primary);
      font-size: 13px;
      font-weight: 600;
      z-index: 2;
    }
    .workspace {
      flex: 1;
      display: flex;
      position: relative;
      min-height: 0;
      background: var(--bg-primary);
    }
    .workspace-left {
      width: 220px;
      padding: 14px;
      border-right: 1px solid var(--border);
      background: var(--bg-primary);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .workspace-main {
      flex: 1;
      padding: 20px;
      background: var(--bg-primary);
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: 12px;
    }
    .chatbar {
      height: 62px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 16px;
      background: var(--bg-secondary);
      border-top: 1px solid var(--border);
      z-index: 2;
    }
    .chatbar-input {
      flex: 1;
      height: 38px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--bg-tertiary, #1d1f26);
      color: var(--text-primary);
      padding: 0 12px;
      font-size: 13px;
    }
    .chatbar-send {
      height: 36px;
      padding: 0 14px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: #2b2d38;
      color: var(--text-primary);
      font-size: 13px;
      cursor: pointer;
    }

    /* Floating Settings Dialog leaving generous visible workspace margins for shader sampling */
    .settings-overlay {
      position: fixed;
      inset: 52px 0 74px 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 20;
    }
    [role="dialog"] {
      pointer-events: auto;
      width: 900px;
      height: 760px;
      max-width: calc(100vw - 380px);
      max-height: calc(100vh - 140px);
      display: flex;
      flex-direction: row;
      border-radius: 16px;
      border: 1px solid var(--border);
      background-color: var(--bg-secondary);
      color: var(--text-primary);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
      overflow: hidden;
    }
    .settings-sidebar {
      width: 228px;
      flex-shrink: 0;
      padding: 16px 12px;
      border-right: 1px solid var(--border);
      background: var(--bg-secondary);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .settings-search-wrap {
      position: relative;
      display: flex;
      align-items: center;
      width: 100%;
    }
    .settings-search-icon {
      position: absolute;
      left: 10px;
      top: 50%;
      transform: translateY(-50%);
      width: 15px;
      height: 15px;
      color: var(--muted-foreground);
      pointer-events: none;
    }
    .settings-search-input {
      width: 100%;
      height: 34px;
      padding: 0 10px 0 32px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg-tertiary, #1c1e26);
      color: var(--text-primary);
      font-size: 13px;
      line-height: 34px;
    }
    .settings-nav {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .settings-nav button {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      height: 34px;
      padding: 0 10px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: var(--text-primary);
      font-size: 13px;
      text-align: left;
      cursor: pointer;
    }
    .settings-nav button[aria-selected="true"] {
      background: rgba(255, 255, 255, 0.1);
      font-weight: 600;
    }
    .settings-col {
      flex: 1;
      min-width: 0;
      overflow-y: auto;
      padding: 20px 24px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      background: var(--bg-primary);
    }
    .settings-heading {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .settings-sub {
      margin: -4px 0 6px;
      font-size: 13px;
      color: var(--muted-foreground);
    }
    .native-card {
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--text-primary);
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 82px;
    }
    .native-card-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 4px;
    }
    .native-card-desc {
      font-size: 12px;
      color: var(--muted-foreground);
    }
    @layer utilities {
      .\!pl-7 {
        padding-left: 28px !important;
      }
      .bg-foreground {
        background-color: var(--foreground);
      }
      .text-background {
        color: var(--background);
      }
    }
    body[data-agy-theme] .surface-composer {
      padding: 1px;
      border-radius: 21px;
      background-color: var(--onyx-frame, #F9F9F9);
      box-shadow: inset 0 1px 2px rgb(10 10 12 / 0.015), 0 0 0 4px var(--onyx-frame, #F9F9F9), 0 0 0 5px rgb(10 10 12 / 0.065);
    }
    body[data-agy-theme] .surface-composer > .surface-composer-card {
      border-radius: 20px;
      background-color: var(--onyx-raised, #FFFFFF);
      box-shadow: inset 0 1px 0 #FFFFFF, 0 0 0 1px rgb(10 10 12 / 0.06);
    }
    .native-switch {
      width: 40px;
      height: 22px;
      border-radius: 999px;
      background: #4f46e5;
      border: none;
      cursor: pointer;
    }
  </style>
  <link rel="stylesheet" href="/live.css" />
</head>
<body data-agy-theme="true">
  <div id="root">
    <div class="app-shell agy-shell">
      <header class="titlebar">
        <span>Antigravity 2.0: Session E2E Visual Check</span>
        <span>Connected</span>
      </header>
      <div class="workspace agy-inset-shell">
        <aside class="workspace-left bg-sidebar">
          <div style="font-size:12px; opacity:0.75;">Active Workspace</div>
          <div style="font-size:13px; font-weight:600;">agentic-patches</div>
          <div id="mock-sidebar-footer" style="margin-top:auto; display:flex; flex-direction:column; gap:6px;">
            <button id="mock-sidebar-settings" type="button" style="text-align:left; padding:6px 8px; border-radius:6px; border:0; background:transparent; color:inherit; cursor:pointer;">Settings</button>
            <button id="mock-sidebar-ssh" type="button" style="text-align:left; padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:transparent; color:inherit; cursor:pointer;">SSH: devbox</button>
          </div>
        </aside>
        <main class="workspace-main agy-sheet bg-background">
          <div style="font-size:13px; opacity:0.7;">Workspace backdrop area (shader visibility zone)</div>
          <div class="prose" id="mock-chat-msg">
            <figure id="mock-sticker-figure">
              <img id="mock-sticker-img" alt="Sticker 24" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="240" height="240" />
              <figcaption id="mock-sticker-caption">Sticker 24</figcaption>
            </figure>
          </div>
        </main>
      </div>
      <div id="antigravity.agentSidePanelInputBox" class="surface-composer relative flex flex-col p-px rounded-2xl bg-card-border">
        <footer class="chatbar surface-composer-card relative z-[1] flex flex-col gap-0 p-1" data-agy-role="composer">
          <div class="relative w-full chatbar-editor-wrap" style="border: 1px solid #d946ef; background: #f4a9c8; flex: 1;">
            <div class="w-full rounded-lg">
              <div class="relative w-full">
                <div id="mock-composer-textarea" contenteditable="true" role="combobox" class="max-h-[300px] rounded-md cursor-text p-2 outline-none" style="border: 1px solid #d946ef; background: #f4a9c8;"></div>
                <div aria-hidden="true">
                  <p data-lexical-placeholder="true" style="margin:0; font-size:13px; opacity:0.6;">Ask anything, @ to mention, / for actions</p>
                </div>
              </div>
            </div>
          </div>
          <div data-agent-composer-root="" class="agy-composer-footer flex w-full items-center justify-between gap-1 p-0.5" style="display:flex; align-items:center; justify-content:space-between; width:100%;">
            <div style="display:flex; align-items:center; gap:6px;">
              <button type="button" style="background:transparent; border:none; color:inherit; font-size:12px;">Claude Opus 4.6</button>
            </div>
            <div style="display:flex; align-items:center; gap:6px;">
              <button id="mock-mic-btn" type="button" aria-label="Record voice memo" data-tooltip-id="input-send-button-record-tooltip" style="width:28px; height:28px; border-radius:9999px; display:flex; align-items:center; justify-content:center;">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/></svg>
              </button>
              <span id="mock-voice-pill" data-testid="voice-live-pill" class="relative flex h-7 rounded-full bg-foreground text-background" style="width:28px; height:28px; border-radius:9999px; display:inline-flex; align-items:center; justify-content:center;">
                <button type="button" data-testid="voice-start-button" aria-label="Start voice mode" style="width:28px; height:28px; border-radius:9999px; border:0; background:transparent;"></button>
              </span>
              <button class="agy-send-button chatbar-send" type="button" data-testid="send-button" aria-label="Send message">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg>
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>

    <div role="menu" id="mock-overview-menu" style="position:fixed; left:12px; top:42px; z-index:20;">
      <button type="button" role="menuitem">Overview</button>
      <button type="button" role="menuitem">Sessions</button>
      <button type="button" role="menuitem">Settings</button>
    </div>

    <div role="listbox" id="mock-model-picker" style="position:fixed; left:260px; bottom:72px; z-index:20; display:flex; flex-direction:column; padding:6px;">
      <button type="button" role="option">Gemini 2.5 Pro</button>
      <button type="button" role="option">Claude Sonnet 4</button>
    </div>

    <div class="settings-overlay">
      <div role="dialog" aria-label="Settings">
        <div class="settings-sidebar">
          <div class="agy-field focus-within-ring relative flex items-center h-8 rounded-lg bg-sidebar-muted border border-border settings-search-wrap">
            <svg class="settings-search-icon absolute left-2 text-muted-foreground pointer-events-none" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input id="settings-search-input" data-settings-search="true" data-testid="settings-search-input" class="settings-search-input w-full h-full !pl-7 pr-7 bg-transparent outline-none no-focus-ring" type="text" role="combobox" placeholder="Search settings" />
          </div>
          <nav class="settings-nav" aria-label="Settings navigation">
            <button type="button" data-tab="general">General</button>
            <button type="button" data-tab="appearance" aria-selected="true" class="is-active">Appearance</button>
            <button type="button" data-tab="models">Models</button>
            <button type="button" data-tab="environment">Environment</button>
            <button type="button" data-tab="browser">Browser</button>
          </nav>
          <div id="mock-settings-google-account" class="account-row" role="button" tabindex="0" style="margin-top:auto; display:flex; align-items:center; gap:8px; padding:8px;">
            <div>
              <div id="mock-settings-google-name">Real Google Name</div>
              <div id="mock-settings-google-email">leaked.user@gmail.com</div>
            </div>
          </div>
        </div>
        <div class="settings-col">
          <h2 class="settings-heading">Appearance</h2>
          <p class="settings-sub">Customize Antigravity appearance, colors, and editor density.</p>
          <div class="native-card" id="native-card-1">
            <div>
              <div class="native-card-title">Compact Sidebar</div>
              <div class="native-card-desc">Reduce spacing in the navigation rail for dense workspaces.</div>
            </div>
            <button type="button" role="switch" aria-checked="true" class="native-switch"></button>
          </div>
          <div class="native-card" id="native-card-2">
            <div>
              <div class="native-card-title">Reduced Motion</div>
              <div class="native-card-desc">Minimize interface transitions across panels and dialogs.</div>
            </div>
            <button type="button" role="switch" aria-checked="false" class="native-switch"></button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <script>
    window.__e2eBrowserOpenedUrls = [];
    window.agyAccountBridge = {
      openBrowser: async (url) => {
        window.__e2eBrowserOpenedUrls.push(url);
        return { ok: true, url };
      },
      getStatus: async () => ({
        active: "ghostchappie@gmail.com",
        profiles: [
          {
            name: "ghostchappie",
            email: "ghostchappie@gmail.com",
            authMethod: "antigravity",
            hasCredentials: true,
            excluded: false,
            inCooldown: true,
            cooldownRemainingSec: 3133,
          },
          {
            name: "default (devbox)",
            email: "",
            authMethod: "claude-desktop",
            hasCredentials: true,
            excluded: false,
            inCooldown: false,
          },
          {
            name: "chatgpt-main",
            email: "vida@chatgpt.test",
            authMethod: "chatgpt-web",
            hasCredentials: true,
            excluded: false,
            inCooldown: false,
          },
        ],
      }),
      getUsage: async () => ({
        accounts: [],
        chatgptUsage: {
          plan: "Plus",
          buckets: [
            {
              label: "GPT-5.2 (3h window)",
              remaining: 64,
              limit: 80,
              remainingFraction: 0.8,
              resetTime: new Date(Date.now() + 90 * 60_000).toISOString(),
            },
          ],
        },
        chatgptModels: [
          { id: "gpt-5.2", label: "GPT-5.2" },
          { id: "gpt-4o", label: "GPT-4o" },
        ],
      }),
    };
  </script>
  <script src="/themePresets.js"></script>
  <script src="/backgrounds.js"></script>
  <script src="/live.js"></script>
</body>
</html>
`;

// ---- Local HTTP server ----
function startServer() {
  const liveCss = fs.readFileSync(path.join(PATCH_DIR, "live.css"), "utf8");
  const themePresetsJs = fs.readFileSync(path.join(PATCH_DIR, "themePresets.js"), "utf8");
  const backgroundsJs = fs.readFileSync(path.join(PATCH_DIR, "backgrounds.js"), "utf8");
  const liveJs = fs.readFileSync(path.join(PATCH_DIR, "live.js"), "utf8");

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === "/live.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(liveCss);
      } else if (req.url === "/themePresets.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(themePresetsJs);
      } else if (req.url === "/backgrounds.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(backgroundsJs);
      } else if (req.url === "/live.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(liveJs);
      } else {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(HARNESS_HTML);
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

// ---- Minimal CDP client using Node 24 built-in WebSocket ----
class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
  async screenshotBuffer() {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(res.data, "base64");
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForDevToolsPort(profileDir, timeoutMs = 15000) {
  const portFile = path.join(profileDir, "DevToolsActivePort");
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      const port = Number(lines[0]);
      if (port > 0) return port;
    }
    await sleep(100);
  }
  throw new Error("Timed out waiting for DevToolsActivePort");
}

async function main() {
  const { server, url } = await startServer();
  const braveArgs = [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader-webgl",
    "--enable-webgl",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--disable-dev-shm-usage",
    "--window-size=1440,960",
    "--remote-debugging-port=0",
    `--user-data-dir=${PROFILE_DIR}`,
    "about:blank",
  ];

  const brave = spawn(BRAVE_BIN, braveArgs, { stdio: ["ignore", "pipe", "pipe"] });
  let stderrTail = "";
  brave.stderr.on("data", (chunk) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
  });

  const report = {
    url,
    consoleErrors: [],
    pageExceptions: [],
    checks: {},
    screenshots: {},
  };

  let cdp = null;
  try {
    const port = await waitForDevToolsPort(PROFILE_DIR);
    const listRes = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error(`No page target found: ${JSON.stringify(targets)}`);
    }

    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 960,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });

    await cdp.send("Page.navigate", { url });
    await sleep(1200);

    // Collect console errors / exceptions
    for (const ev of cdp.events) {
      if (ev.method === "Runtime.exceptionThrown") {
        report.pageExceptions.push(ev.params?.exceptionDetails?.text || JSON.stringify(ev.params));
      } else if (ev.method === "Runtime.consoleAPICalled" && ev.params?.type === "error") {
        report.consoleErrors.push((ev.params.args || []).map((a) => a.value ?? a.description).join(" "));
      }
    }

    // ---- CHECK 1: Appearance panel mounting & layout ----
    const check1 = await cdp.eval(`(() => {
      const panel = document.getElementById("agy-appearance-panel");
      const col = document.querySelector(".settings-col");
      const cards = panel ? Array.from(panel.querySelectorAll(".agy-bg-card")) : [];
      const buttons = panel ? Array.from(panel.querySelectorAll("button")).map((b) => (b.textContent || "").trim()) : [];
      const hasBrowse65 = buttons.some((t) => /browse\\s*65/i.test(t));
      const inputs = panel ? Array.from(panel.querySelectorAll("input.agy-bg-input")).map((el) => {
        const r = el.getBoundingClientRect();
        return { placeholder: el.placeholder, type: el.type, width: Math.round(r.width), height: Math.round(r.height), visible: r.width > 40 && r.height > 16 };
      }) : [];
      const prevEl = panel?.previousElementSibling;
      const nextEl = panel?.nextElementSibling;
      const webglOk = (() => {
        const c = document.createElement("canvas");
        const gl = c.getContext("webgl2") || c.getContext("webgl");
        return gl ? { ok: true, renderer: gl.getParameter(gl.RENDERER), version: gl.getParameter(gl.VERSION) } : { ok: false };
      })();
      return {
        mounted: Boolean(panel),
        insideSettingsCol: Boolean(panel && col && col.contains(panel)),
        prependedAttr: panel ? panel.getAttribute("data-agy-prepended") : null,
        prevSiblingTag: prevEl?.tagName || null,
        prevSiblingText: (prevEl?.textContent || "").trim().slice(0, 60),
        nextSiblingId: nextEl?.id || null,
        bgCardCount: cards.length,
        hasBrowse65,
        inputs,
        hasBgEngine: Boolean(window.__agyBgEngine),
        hasAccountBridge: Boolean(window.agyAccountBridge),
        documentHidden: document.hidden,
        webglOk,
      };
    })()`);
    report.checks.check1_mount = check1;

    // ---- CHECK 5 (initial dark mode): Search settings icon alignment ----
    const searchAlignDark = await cdp.eval(`(() => {
      const inp = document.getElementById("settings-search-input");
      const icon = document.querySelector(".settings-search-icon");
      const ir = inp.getBoundingClientRect();
      const sr = icon.getBoundingClientRect();
      const inputCenterY = ir.top + ir.height / 2;
      const iconCenterY = sr.top + sr.height / 2;
      const deltaY = Math.round(Math.abs(iconCenterY - inputCenterY) * 100) / 100;
      return { inputRect: { top: ir.top, height: ir.height }, iconRect: { top: sr.top, height: sr.height }, deltaY, pass: deltaY <= 2 };
    })()`);

    // ---- CHECK 2: Gradient Blinds & Aurora shader activation + real pixel sampling ----
    const clickGradientBlinds = await cdp.eval(`(() => {
      const card = document.querySelector('.agy-bg-card[data-bg-id="gradient-blinds"]');
      if (!card) return { found: false };
      card.click();
      return { found: true, selected: card.classList.contains("is-selected") };
    })()`);
    await sleep(700);

    const gbState = await cdp.eval(`(() => {
      const host = document.getElementById("agy-fx-bg-host");
      const canvas = host?.querySelector("canvas");
      const dialog = document.querySelector('[role="dialog"]');
      const titlebar = document.querySelector(".titlebar");
      const chatbar = document.querySelector(".chatbar");
      const workspace = document.querySelector(".workspace");
      const dr = dialog.getBoundingClientRect();
      return {
        htmlClasses: Array.from(document.documentElement.classList),
        hostPresent: Boolean(host),
        canvasRect: canvas ? { w: canvas.width, h: canvas.height, cssW: canvas.getBoundingClientRect().width, cssH: canvas.getBoundingClientRect().height } : null,
        workspaceBg: getComputedStyle(workspace).backgroundColor,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        dialogBg: getComputedStyle(dialog).backgroundColor,
        titlebarBg: getComputedStyle(titlebar).backgroundColor,
        chatbarBg: getComputedStyle(chatbar).backgroundColor,
        dialogRect: { left: Math.round(dr.left), top: Math.round(dr.top), right: Math.round(dr.right), bottom: Math.round(dr.bottom) },
      };
    })()`);

    const gbPngBuf = await cdp.screenshotBuffer();
    const gbPng = decodePng(gbPngBuf);
    // Sample left workspace margin outside Settings dialog: x in [10, dialogLeft - 15], y in [80, 860]
    const sampleX1 = Math.max(40, gbState.dialogRect.left - 15);
    const gbWorkspacePixels = sampleRegionStats(gbPng, 10, 80, sampleX1, 860);
    // Also sample right workspace margin outside Settings dialog
    const gbRightPixels = sampleRegionStats(gbPng, gbState.dialogRect.right + 15, 80, 1430, 860);

    // Now click Aurora
    const clickAurora = await cdp.eval(`(() => {
      const card = document.querySelector('.agy-bg-card[data-bg-id="aurora"]');
      if (!card) return { found: false };
      card.click();
      return { found: true, selected: card.classList.contains("is-selected") };
    })()`);
    await sleep(700);

    const auroraShot1Buf = await cdp.screenshotBuffer();
    await sleep(1200);
    const auroraShot2Buf = await cdp.screenshotBuffer();
    fs.writeFileSync(DARK_SHOT_PATH, auroraShot2Buf);
    report.screenshots.darkShader = DARK_SHOT_PATH;

    const auroraPng1 = decodePng(auroraShot1Buf);
    const auroraPng2 = decodePng(auroraShot2Buf);
    const auroraWorkspacePixels = sampleRegionStats(auroraPng2, 10, 80, sampleX1, 860);
    const auroraRightPixels = sampleRegionStats(auroraPng2, gbState.dialogRect.right + 15, 80, 1430, 860);
    const auroraAnimationDiff = diffRegions(auroraPng1, auroraPng2, gbState.dialogRect.right + 15, 80, 1430, 860);
    const gbVsAuroraDiff = diffRegions(gbPng, auroraPng2, 10, 80, sampleX1, 860);

    const dialogColor = parseCssColor(gbState.dialogBg);
    const workspaceColor = parseCssColor(gbState.workspaceBg);

    report.checks.check2_shaders = {
      clickGradientBlinds,
      clickAurora,
      gbState,
      dialogOpaqueAlpha: dialogColor?.a ?? null,
      workspaceAlpha: workspaceColor?.a ?? null,
      gbWorkspacePixels,
      gbRightPixels,
      auroraWorkspacePixels,
      auroraRightPixels,
      auroraAnimationDiff,
      gbVsAuroraDiff,
    };

    // ---- CHECK 3: Nord Light theme + WCAG contrast >= 4.5:1 ----
    const clickNordLight = await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll(".agy-theme-card")).find((b) => b.title === "Nord Light" || (b.textContent || "").trim() === "Nord Light");
      if (!btn) return { found: false };
      btn.click();
      return { found: true };
    })()`);
    await sleep(400);

    const lightState = await cdp.eval(`(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const heading = document.querySelector(".settings-heading");
      const card = document.getElementById("native-card-1");
      const cardTitle = card?.querySelector(".native-card-title");
      const cardDesc = card?.querySelector(".native-card-desc");
      const panel = document.getElementById("agy-appearance-panel");
      const panelTitle = panel?.querySelector(".agy-bg-title");
      const inp = document.getElementById("settings-search-input");
      const icon = document.querySelector(".settings-search-icon");
      const ir = inp.getBoundingClientRect();
      const sr = icon.getBoundingClientRect();
      return {
        htmlClasses: Array.from(document.documentElement.classList),
        themeStyleExists: Boolean(document.getElementById("agy-theme-style")),
        dialogBg: getComputedStyle(dialog).backgroundColor,
        headingColor: getComputedStyle(heading).color,
        cardBg: getComputedStyle(card).backgroundColor,
        cardTitleColor: getComputedStyle(cardTitle).color,
        cardDescColor: getComputedStyle(cardDesc).color,
        panelBg: getComputedStyle(panel).backgroundColor,
        panelTitleColor: getComputedStyle(panelTitle).color,
        searchAlignLight: {
          deltaY: Math.round(Math.abs((sr.top + sr.height / 2) - (ir.top + ir.height / 2)) * 100) / 100,
        },
      };
    })()`);

    const lightShotBuf = await cdp.screenshotBuffer();
    fs.writeFileSync(LIGHT_SHOT_PATH, lightShotBuf);
    report.screenshots.lightTheme = LIGHT_SHOT_PATH;

    const cardBgC = parseCssColor(lightState.cardBg);
    const cardTitleC = parseCssColor(lightState.cardTitleColor);
    const dialogBgC = parseCssColor(lightState.dialogBg);
    const headingC = parseCssColor(lightState.headingColor);
    const panelTitleC = parseCssColor(lightState.panelTitleColor);
    const cardContrast = cardBgC && cardTitleC ? wcagContrast(cardTitleC, cardBgC) : null;
    const headingContrast = dialogBgC && headingC ? wcagContrast(headingC, dialogBgC) : null;
    const panelTitleContrast = dialogBgC && panelTitleC ? wcagContrast(panelTitleC, dialogBgC) : null;

    report.checks.check3_nordLight = {
      clickNordLight,
      lightState,
      contrast: {
        nativeCardTitleOnCard: cardContrast,
        headingOnDialog: headingContrast,
        panelTitleOnDialog: panelTitleContrast,
        passAllGte45:
          cardContrast !== null &&
          cardContrast >= 4.5 &&
          headingContrast !== null &&
          headingContrast >= 4.5 &&
          panelTitleContrast !== null &&
          panelTitleContrast >= 4.5,
      },
    };

    // ---- CHECK 4: Default theme removes #agy-theme-style cleanly ----
    const clickDefault = await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll(".agy-theme-card")).find((b) => b.title === "Default" || (b.textContent || "").trim() === "Default");
      if (!btn) return { found: false };
      btn.click();
      return { found: true };
    })()`);
    await sleep(300);

    const defaultState = await cdp.eval(`(() => {
      const html = document.documentElement;
      return {
        themeStylePresent: Boolean(document.getElementById("agy-theme-style")),
        legacyThemeStylePresent: Boolean(document.getElementById("agy-custom-theme-style")),
        hasCustomThemeClass: html.classList.contains("agy-custom-theme"),
        hasCustomThemeLightClass: html.classList.contains("agy-custom-theme-light"),
        htmlStyleAttr: html.getAttribute("style"),
        storedTheme: localStorage.getItem("agy.customTheme.v1"),
      };
    })()`);
    report.checks.check4_defaultReset = {
      clickDefault,
      defaultState,
      pass:
        !defaultState.themeStylePresent &&
        !defaultState.legacyThemeStylePresent &&
        !defaultState.hasCustomThemeClass &&
        !defaultState.hasCustomThemeLightClass,
    };

    // ---- CHECK 5: Search settings icon alignment summary ----
    report.checks.check5_searchIconAlign = {
      darkMode: searchAlignDark,
      lightMode: {
        deltaY: lightState.searchAlignLight.deltaY,
        pass: lightState.searchAlignLight.deltaY <= 2,
      },
    };

    // ---- CHECK 6: No redundant badge, all Appearance controls work (glass, blur, dim, pointer, tier) + custom theme keeps bg transparent ----
    const check6 = await cdp.eval(`(() => {
      const panel = document.getElementById("agy-appearance-panel");
      const hasBgBadge = Boolean(panel?.querySelector(".agy-bg-active-badge"));
      const auroraCard = panel?.querySelector('.agy-bg-card[data-bg-id="aurora"]');
      auroraCard?.click();

      // Switch to Dracula custom theme while Aurora is active and verify workspace stays transparent!
      const draculaBtn = Array.from(document.querySelectorAll(".agy-theme-card")).find((b) => b.title === "Dracula");
      draculaBtn?.click();

      const shellBg = getComputedStyle(document.querySelector(".agy-shell")).backgroundColor;
      const insetBg = getComputedStyle(document.querySelector(".agy-inset-shell")).backgroundColor;
      const sheetBg = getComputedStyle(document.querySelector(".agy-sheet")).backgroundColor;
      const sidebar = document.querySelector(".bg-sidebar");
      const glassOnFilter = getComputedStyle(sidebar).backdropFilter;

      // Toggle Glass OFF then ON
      const glassCb = panel?.querySelector('.agy-bg-check input[type="checkbox"]');
      glassCb.checked = false;
      glassCb.dispatchEvent(new Event("change", { bubbles: true }));
      const glassOffClass = document.documentElement.classList.contains("agy-bg-glass");
      glassCb.checked = true;
      glassCb.dispatchEvent(new Event("change", { bubbles: true }));
      const glassOnClass = document.documentElement.classList.contains("agy-bg-glass");

      // Open More options, adjust Dim, Blur, and click Saver tier (must NOT collapse <details>)
      const more = panel?.querySelector("details.agy-bg-more");
      if (more) more.open = true;
      const ranges = panel ? Array.from(panel.querySelectorAll('input[type="range"].agy-bg-range')) : [];
      const dimRange = ranges[0];
      const blurRange = ranges[1];
      if (dimRange) {
        dimRange.value = "40";
        dimRange.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (blurRange) {
        blurRange.value = "18";
        blurRange.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const dimOpacity = document.getElementById("agy-fx-bg-dim")?.style.opacity || null;
      const panelBlurVar = document.documentElement.style.getPropertyValue("--agy-panel-blur").trim();
      const sidebarBlurAfter = getComputedStyle(sidebar).backdropFilter;

      // Click Pointer -> Reactive
      const reactiveBtn = panel?.querySelector('.agy-bg-seg-btn[data-pointer-mode="reactive"]');
      reactiveBtn?.click();

      // Click Performance -> Saver
      const saverBtn = panel?.querySelector('.agy-bg-seg-btn[data-tier-key="saver"]');
      saverBtn?.click();
      const detailsStayedOpen = Boolean(more && more.open);
      const cfg = window.__agyBackgrounds?.getConfig?.() || null;

      return {
        hasBgBadge,
        shellBg,
        insetBg,
        sheetBg,
        glassOnFilter,
        glassOffClass,
        glassOnClass,
        dimOpacity,
        panelBlurVar,
        sidebarBlurAfter,
        pointerMode: cfg?.pointerMode || null,
        tier: cfg?.tier || null,
        detailsStayedOpen,
        pass:
          !hasBgBadge &&
          shellBg === "rgba(0, 0, 0, 0)" &&
          insetBg === "rgba(0, 0, 0, 0)" &&
          sheetBg === "rgba(0, 0, 0, 0)" &&
          !glassOffClass &&
          glassOnClass &&
          dimOpacity === "0.4" &&
          panelBlurVar === "18px" &&
          sidebarBlurAfter.includes("18px") &&
          cfg?.pointerMode === "reactive" &&
          cfg?.tier === "saver" &&
          detailsStayedOpen,
      };
    })()`);
    report.checks.check6_controlsAndCustomThemeBg = check6;

    // ---- CHECK 7: Compact non-interactive stickers without caption ----
    const check7 = await cdp.eval(`(() => {
      const img = document.getElementById("mock-sticker-img");
      const cap = document.getElementById("mock-sticker-caption");
      const fig = document.getElementById("mock-sticker-figure");
      const imgCs = getComputedStyle(img);
      const capCs = getComputedStyle(cap);
      const figCs = getComputedStyle(fig);
      return {
        stickerAttr: img.getAttribute("data-agy-sticker"),
        draggable: img.draggable,
        maxWidth: imgCs.maxWidth,
        maxHeight: imgCs.maxHeight,
        imgPointerEvents: imgCs.pointerEvents,
        wrapPointerEvents: figCs.pointerEvents,
        captionDisplay: capCs.display,
        pass:
          img.getAttribute("data-agy-sticker") === "1" &&
          img.draggable === false &&
          imgCs.maxWidth === "96px" &&
          imgCs.maxHeight === "96px" &&
          imgCs.pointerEvents === "none" &&
          figCs.pointerEvents === "none" &&
          capCs.display === "none",
      };
    })()`);
    report.checks.check7_stickers = check7;

    // ---- CHECK 8: Overview dropdown Browser button ----
    const check8 = await cdp.eval(`(() => {
      const menu = document.getElementById("mock-overview-menu");
      const btn = menu?.querySelector('[data-agy-overview-browser="1"]');
      if (!btn) return { found: false, pass: false };
      btn.click();
      return {
        found: true,
        text: (btn.textContent || "").trim(),
        openedUrls: window.__e2eBrowserOpenedUrls,
        pass:
          (btn.textContent || "").trim() === "Browser" &&
          Array.isArray(window.__e2eBrowserOpenedUrls) &&
          window.__e2eBrowserOpenedUrls.length === 1,
      };
    })()`);
    report.checks.check8_overviewBrowserBtn = check8;

    // ---- CHECK 9: 1:1 Claude-style Profile Bar below SSH: devbox ----
    const check9 = await cdp.eval(`(() => {
      const bar = document.getElementById("agy-sidebar-profile-bar");
      const sshBtn = document.getElementById("mock-sidebar-ssh");
      if (!bar || !sshBtn) return { found: Boolean(bar), pass: false };
      const br = bar.getBoundingClientRect();
      const sr = sshBtn.getBoundingClientRect();
      const avatar = bar.querySelector(".agy-sidebar-profile-avatar");
      const nameEl = bar.querySelector(".agy-sidebar-profile-name");
      const planEl = bar.querySelector(".agy-sidebar-profile-plan");
      const chevEl = bar.querySelector(".agy-sidebar-profile-chevron");
      const avCs = avatar ? getComputedStyle(avatar) : null;
      const nameCs = nameEl ? getComputedStyle(nameEl) : null;
      const planCs = planEl ? getComputedStyle(planEl) : null;
      const planRect = planEl ? planEl.getBoundingClientRect() : null;
      const chevRect = chevEl ? chevEl.getBoundingClientRect() : null;
      const chevGap = planRect && chevRect ? Math.round((chevRect.left - planRect.right) * 10) / 10 : null;
      const belowSsh = br.top >= sr.bottom - 1;
      const avatarNoBorder = avCs ? (avCs.borderTopWidth === "0px" && avCs.boxShadow === "none") : false;
      const nonBoldName = nameCs ? Number(nameCs.fontWeight) <= 400 : false;
      const nonBoldPlan = planCs ? Number(planCs.fontWeight) <= 400 && planCs.backgroundColor === "rgba(0, 0, 0, 0)" : false;
      const chevClose = chevGap !== null && chevGap >= 0 && chevGap <= 16;
      return {
        found: true,
        belowSsh,
        barTop: Math.round(br.top),
        sshBottom: Math.round(sr.bottom),
        avatarSize: avCs ? [avCs.width, avCs.height] : null,
        avatarNoBorder,
        nameText: nameEl?.textContent || "",
        nameWeight: nameCs?.fontWeight || null,
        planText: planEl?.textContent || "",
        planWeight: planCs?.fontWeight || null,
        chevGap,
        pass: belowSsh && avatarNoBorder && nonBoldName && nonBoldPlan && chevClose,
      };
    })()`);
    report.checks.check9_claudeProfileBar = check9;

    // ---- CHECK 10: Settings dialog masks raw Google email ----
    const check10 = await cdp.eval(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const emailEl = document.getElementById("mock-settings-google-email");
      const visibleText = dlg ? dlg.innerText : "";
      const leakedEmailVisible = visibleText.toLowerCase().includes("leaked.user@gmail.com");
      const emailHidden = emailEl ? getComputedStyle(emailEl).display === "none" : true;
      return {
        leakedEmailVisible,
        emailHidden,
        pass: !leakedEmailVisible && emailHidden,
      };
    })()`);
    report.checks.check10_settingsEmailMask = check10;

    // ---- CHECK 11: Fine-tuneable Colors (Accent + Background + Ribbon) + Settings dialog theme match ----
    const check11 = await cdp.eval(`(() => {
      const panel = document.getElementById("agy-appearance-panel");
      const bgHexInput = panel?.querySelector('input[data-color-hex="bg"]');
      const ribbonHexInput = panel?.querySelector('input[data-color-hex="ribbon"]');
      const accentHexInput = panel?.querySelector('input[data-color-hex="accent"]');
      if (!bgHexInput || !ribbonHexInput || !accentHexInput) {
        return { foundAllInputs: false, pass: false };
      }

      // Set pink background (#f4a9c8) + crisp white ribbon (#ffffff)
      bgHexInput.value = "#f4a9c8";
      bgHexInput.dispatchEvent(new Event("input", { bubbles: true }));
      ribbonHexInput.value = "#ffffff";
      ribbonHexInput.dispatchEvent(new Event("input", { bubbles: true }));

      const stored = JSON.parse(localStorage.getItem("agy.customTheme.v1") || "{}");
      const themeStyle = document.getElementById("agy-theme-style")?.textContent || "";
      const dlg = document.querySelector('[role="dialog"]');
      const heading = document.querySelector(".settings-heading");
      const dlgBg = dlg ? getComputedStyle(dlg).backgroundColor : "";
      const headingColor = heading ? getComputedStyle(heading).color : "";
      const bgCfg = window.__agyBackgrounds?.getConfig?.() || null;

      return {
        foundAllInputs: true,
        storedBgOverride: stored.bgOverride || null,
        storedRibbonOverride: stored.ribbonOverride || null,
        hasBgTokenInCss: themeStyle.includes("--agy-theme-bg: #f4a9c8"),
        hasRibbonTokenInCss: themeStyle.includes("--agy-theme-ribbon: #ffffff"),
        dialogBg: dlgBg,
        headingColor,
        bgCfg,
      };
    })()`);
    const pinkDlgBgC = parseCssColor(check11.dialogBg);
    const pinkHeadingC = parseCssColor(check11.headingColor);
    const pinkContrast = pinkDlgBgC && pinkHeadingC ? wcagContrast(pinkHeadingC, pinkDlgBgC) : null;
    const pinkDialogMatches =
      pinkDlgBgC !== null &&
      Math.abs(pinkDlgBgC.r - 244) <= 2 &&
      Math.abs(pinkDlgBgC.g - 169) <= 2 &&
      Math.abs(pinkDlgBgC.b - 200) <= 2;
    report.checks.check11_colorsAndDialogTheme = {
      ...check11,
      pinkContrast,
      pinkDialogMatches,
      pass:
        Boolean(check11.foundAllInputs) &&
        check11.storedBgOverride === "#f4a9c8" &&
        check11.storedRibbonOverride === "#ffffff" &&
        check11.hasBgTokenInCss &&
        check11.hasRibbonTokenInCss &&
        pinkDialogMatches &&
        pinkContrast !== null &&
        pinkContrast >= 4.5,
    };

    // ---- CHECK 12: #270b16 dialog zero blue cast + frosted glass on dialog & composer + borderless SSH pill + Search input + Hot Pink preset ----
    const check12 = await cdp.eval(`(() => {
      const panel = document.getElementById("agy-appearance-panel");
      const bgHexInput = panel?.querySelector('input[data-color-hex="bg"]');
      if (bgHexInput) {
        bgHexInput.value = "#270b16";
        bgHexInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const dlg = document.querySelector('[role="dialog"]');
      const composer = document.querySelector('.surface-composer-card');
      const sshBtn = document.getElementById("mock-sidebar-ssh");
      const searchWrap = document.querySelector(".settings-search-wrap");
      const searchInput = document.getElementById("settings-search-input");
      const searchIcon = document.querySelector(".settings-search-icon");

      const dlgCs = getComputedStyle(dlg);
      const compCs = getComputedStyle(composer);
      const sshCs = getComputedStyle(sshBtn);
      const swCs = getComputedStyle(searchWrap);
      const siCs = getComputedStyle(searchInput);
      const ir = searchInput.getBoundingClientRect();
      const sr = searchIcon.getBoundingClientRect();

      const darkRoseDialog = {
        bg: dlgCs.backgroundColor,
        backdropFilter: dlgCs.backdropFilter,
      };
      const composerGlass = {
        bg: compCs.backgroundColor,
        backdropFilter: compCs.backdropFilter,
      };
      const sshBorderless = {
        role: sshBtn.dataset.agyRole || null,
        borderTopWidth: sshCs.borderTopWidth,
        bg: sshCs.backgroundColor,
        boxShadow: sshCs.boxShadow,
      };
      const searchBox = {
        wrapBorderWidth: swCs.borderTopWidth,
        wrapRadius: swCs.borderTopLeftRadius,
        wrapFlexDir: swCs.flexDirection,
        inputBorderWidth: siCs.borderTopWidth,
        inputBg: siCs.backgroundColor,
        inputPaddingLeft: Math.round(parseFloat(siCs.paddingLeft) * 100) / 100,
        iconGapPx: Math.round(((ir.left + parseFloat(siCs.paddingLeft)) - sr.right) * 100) / 100,
        iconDeltaY: Math.round(Math.abs((sr.top + sr.height / 2) - (ir.top + ir.height / 2)) * 100) / 100,
        noOverlap: sr.right <= ir.left + parseFloat(siCs.paddingLeft) + 0.5,
      };

      // Switch to Hot Pink flagship preset and verify white text, accent submit button, soft voice pill, and 0 dim veil
      window.__agyBackgrounds?.setConfig?.({ dimExplicit: false });
      const pinkBtn = Array.from(document.querySelectorAll(".agy-theme-card")).find((b) => b.title === "Hot Pink");
      pinkBtn?.click();
      const submitBtn = composer?.querySelector('button[data-testid="send-button"], button[type="submit"]');
      const voicePill = composer?.querySelector('[data-testid="voice-live-pill"]');
      const outerComposer = document.querySelector(".surface-composer");
      const outerCs = outerComposer ? getComputedStyle(outerComposer) : null;
      const heading = document.querySelector(".settings-heading");
      const dimEl = document.getElementById("agy-fx-bg-dim");

      return {
        darkRoseDialog,
        composerGlass,
        outerComposerClean: Boolean(
          outerCs &&
          outerCs.backgroundColor === "rgba(0, 0, 0, 0)" &&
          outerCs.boxShadow === "none" &&
          outerCs.paddingTop === "0px"
        ),
        sshBorderless,
        searchBox,
        vibrantPinkFound: Boolean(pinkBtn),
        vibrantPinkHeadingColor: heading ? getComputedStyle(heading).color : null,
        vibrantPinkSubmitBg: submitBtn ? getComputedStyle(submitBtn).backgroundColor : null,
        vibrantPinkSubmitFg: submitBtn ? getComputedStyle(submitBtn).color : null,
        vibrantPinkVoicePillBg: voicePill ? getComputedStyle(voicePill).backgroundColor : null,
        vibrantPinkDimOpacity: dimEl ? dimEl.style.opacity : null,
        vibrantPinkDialogBg: dlg ? getComputedStyle(dlg).backgroundColor : null,
      };
    })()`);
    const darkRoseC = parseCssColor(check12.darkRoseDialog.bg);
    const compBgC = parseCssColor(check12.composerGlass.bg);
    const submitBgC = parseCssColor(check12.vibrantPinkSubmitBg);
    const submitFgC = parseCssColor(check12.vibrantPinkSubmitFg);
    const voicePillBgC = parseCssColor(check12.vibrantPinkVoicePillBg);
    const headingPinkC = parseCssColor(check12.vibrantPinkHeadingColor);
    const darkRoseNoBlue =
      darkRoseC !== null &&
      darkRoseC.r > darkRoseC.b &&
      Math.abs(darkRoseC.r - 39) <= 2 &&
      Math.abs(darkRoseC.g - 11) <= 2 &&
      Math.abs(darkRoseC.b - 22) <= 2 &&
      darkRoseC.a < 0.95;
    const composerFrosted =
      check12.outerComposerClean &&
      compBgC !== null &&
      compBgC.a < 0.95 &&
      String(check12.composerGlass.backdropFilter || "").includes("blur(");
    const sshClean =
      check12.sshBorderless.borderTopWidth === "0px" &&
      check12.sshBorderless.bg === "rgba(0, 0, 0, 0)" &&
      check12.sshBorderless.boxShadow === "none";
    const searchClean =
      check12.searchBox.wrapBorderWidth === "1px" &&
      check12.searchBox.wrapRadius === "8px" &&
      check12.searchBox.wrapFlexDir === "row" &&
      check12.searchBox.inputBorderWidth === "0px" &&
      check12.searchBox.inputBg === "rgba(0, 0, 0, 0)" &&
      check12.searchBox.iconDeltaY <= 1 &&
      check12.searchBox.noOverlap &&
      check12.searchBox.iconGapPx >= 4 &&
      check12.searchBox.iconGapPx <= 12;
    const vibrantPinkClean =
      check12.vibrantPinkFound &&
      check12.vibrantPinkDimOpacity === "0" &&
      headingPinkC !== null &&
      headingPinkC.r >= 245 &&
      headingPinkC.g >= 245 &&
      headingPinkC.b >= 245 &&
      submitBgC !== null &&
      submitBgC.r >= 240 &&
      submitBgC.b >= 120 &&
      submitFgC !== null &&
      submitFgC.r >= 245 &&
      voicePillBgC !== null &&
      voicePillBgC.r >= 180;

    report.checks.check12_uiPolishAndVibrantPink = {
      ...check12,
      darkRoseNoBlue,
      composerFrosted,
      sshClean,
      searchClean,
      vibrantPinkClean,
      pass: darkRoseNoBlue && composerFrosted && sshClean && searchClean && vibrantPinkClean,
    };

    // ---- CHECK 13: Pixel-defect regressions (search icon row, theme card bounds, composer textarea border/bg, account menu width & clean rows, profile bar & SSH focus) ----
    const check13 = await cdp.eval(`(async () => {
      const searchIcon = document.querySelector(".settings-search-icon");
      const searchInput = document.getElementById("settings-search-input");
      const sr = searchIcon.getBoundingClientRect();
      const ir = searchInput.getBoundingClientRect();
      const inputTextLeft = ir.left + parseFloat(getComputedStyle(searchInput).paddingLeft || "0");
      const iconGapPx = Math.round((inputTextLeft - sr.right) * 100) / 100;
      const searchRowOk =
        sr.right <= inputTextLeft + 0.5 &&
        iconGapPx >= 4 &&
        iconGapPx <= 12 &&
        Math.abs((sr.top + sr.height / 2) - (ir.top + ir.height / 2)) <= 2;

      const themeCards = Array.from(document.querySelectorAll(".agy-theme-card"));
      const themeCardMetrics = themeCards.slice(0, 6).map((card) => {
        const cr = card.getBoundingClientRect();
        const label = card.querySelector(".agy-theme-name");
        const lr = label ? label.getBoundingClientRect() : null;
        return {
          title: card.title,
          cardHeight: Math.round(cr.height),
          labelInside:
            lr !== null &&
            lr.top >= cr.top - 0.5 &&
            lr.bottom <= cr.bottom + 0.5 &&
            lr.left >= cr.left - 0.5 &&
            lr.right <= cr.right + 0.5,
        };
      });
      const allThemeCardsFit =
        themeCardMetrics.length >= 4 &&
        themeCardMetrics.every((m) => m.cardHeight >= 68 && m.labelInside);

      const ta = document.getElementById("mock-composer-textarea");
      const taWrap = document.querySelector(".chatbar-editor-wrap");
      const taCs = getComputedStyle(ta);
      const wrapCs = getComputedStyle(taWrap);
      const composerTextareaClean =
        taCs.borderTopWidth === "0px" &&
        taCs.backgroundColor === "rgba(0, 0, 0, 0)" &&
        wrapCs.borderTopWidth === "0px" &&
        wrapCs.backgroundColor === "rgba(0, 0, 0, 0)";

      const sshBtn = document.getElementById("mock-sidebar-ssh");
      sshBtn.focus();
      const sshFocusCs = getComputedStyle(sshBtn);
      const sshFocusClean =
        sshFocusCs.borderTopWidth === "0px" &&
        sshFocusCs.outlineStyle === "none";

      const profileBar = document.getElementById("agy-sidebar-profile-bar");
      const pbCs = getComputedStyle(profileBar);
      const profileBarBordersClean =
        pbCs.borderTopWidth === "1px" &&
        pbCs.borderLeftWidth === "0px" &&
        pbCs.borderRightWidth === "0px" &&
        pbCs.borderBottomWidth === "0px";

      // Open account pool popup via profile bar click and verify width >= 340px + zero pill borders
      profileBar.click();
      await new Promise((r) => setTimeout(r, 150));
      const menu = document.getElementById("agy-account-menu");
      const menuRect = menu ? menu.getBoundingClientRect() : null;
      const typeTags = menu ? Array.from(menu.querySelectorAll(".agy-m3-type-tag")) : [];
      const cooldownPills = menu ? Array.from(menu.querySelectorAll(".agy-m3-badge-cooldown")) : [];
      const emailEl = menu ? menu.querySelector(".agy-m3-email") : null;
      const subEl = menu ? menu.querySelector(".agy-m3-sub") : null;
      const accountMenuOk =
        Boolean(menu) &&
        !menu.hidden &&
        menuRect !== null &&
        menuRect.width >= 340 &&
        typeTags.length === 0 &&
        cooldownPills.length === 0 &&
        emailEl?.textContent === "ghostchappie@gmail.com" &&
        emailEl.scrollWidth <= emailEl.clientWidth + 1 &&
        String(subEl?.textContent || "").includes("Antigravity") &&
        String(subEl?.textContent || "").includes("Cooldown");

      // Close menu cleanly
      profileBar.click();

      return {
        searchRow: { iconRight: Math.round(sr.right), inputTextLeft: Math.round(inputTextLeft), iconGapPx, ok: searchRowOk },
        themeCardMetrics,
        allThemeCardsFit,
        composerTextarea: {
          borderTopWidth: taCs.borderTopWidth,
          bg: taCs.backgroundColor,
          wrapBorderTopWidth: wrapCs.borderTopWidth,
          wrapBg: wrapCs.backgroundColor,
          ok: composerTextareaClean,
        },
        sshFocusClean,
        profileBarBordersClean,
        accountMenu: {
          width: menuRect ? Math.round(menuRect.width) : 0,
          typeTagCount: typeTags.length,
          cooldownPillCount: cooldownPills.length,
          email: emailEl?.textContent || null,
          sub: subEl?.textContent || null,
          ok: accountMenuOk,
        },
        pass:
          searchRowOk &&
          allThemeCardsFit &&
          composerTextareaClean &&
          sshFocusClean &&
          profileBarBordersClean &&
          accountMenuOk,
      };
    })()`);
    report.checks.check13_pixelPolish = check13;

    // ---- CHECK 14: Unified Settings -> Accounts per-provider cards + ChatGPT Web usage & OpenAI logo in Models & Model Picker ----
    const check14 = await cdp.eval(`(async () => {
      // 1. Model picker dropdown has ChatGPT models with OpenAI SVG logo
      const picker = document.getElementById("mock-model-picker");
      const pickerModels = picker ? Array.from(picker.querySelectorAll('[data-agy-chatgpt-model="1"]')) : [];
      const pickerHasOpenAiSvg = pickerModels.every((btn) => Boolean(btn.querySelector("svg.agy-openai-logo")));
      if (pickerModels[0]) pickerModels[0].click();
      const selectedChatGptModel = localStorage.getItem("agy.selectedChatGptModel.v1");

      // 2. Settings -> Models shows ChatGPT Web usage panel with OpenAI logo & usage bar
      const modelsTab = document.querySelector('.settings-nav button[data-tab="models"]');
      modelsTab?.click();
      await new Promise((r) => setTimeout(r, 150));
      const usagePanel = document.getElementById("agy-chatgpt-usage-panel");
      const usageHasLogo = Boolean(usagePanel?.querySelector("svg.agy-openai-logo"));
      const usageHasPlan = String(usagePanel?.textContent || "").includes("Plus");
      const usageHasBar = Boolean(usagePanel?.querySelector(".agy-usage-bar-fill"));
      const usageChips = usagePanel ? usagePanel.querySelectorAll(".agy-chatgpt-model-chip").length : 0;

      // 3. Settings -> Accounts shows 4 unified provider cards with header + toggle on same horizontal line
      const accountsTab = document.getElementById("agy-settings-tab-accounts");
      accountsTab?.click();
      await new Promise((r) => setTimeout(r, 150));
      const accountsView = document.getElementById("agy-settings-accounts-view");
      const cards = accountsView ? Array.from(accountsView.querySelectorAll(".agy-provider-card")) : [];
      const providerSummary = cards.map((card) => {
        const title = card.querySelector(".agy-provider-title");
        const toggle = card.querySelector('input[type="checkbox"][role="switch"]');
        const list = card.querySelector(".agy-provider-list");
        const tr = title.getBoundingClientRect();
        const tgr = toggle.getBoundingClientRect();
        const lr = list.getBoundingClientRect();
        return {
          id: card.dataset.providerId,
          label: (title.textContent || "").trim(),
          sameLine: Math.abs((tr.top + tr.height / 2) - (tgr.top + tgr.height / 2)) <= 4,
          listBelowHeader: lr.top >= tr.bottom - 1,
          hasOpenAiSvg: Boolean(title.querySelector("svg.agy-openai-logo")),
          rows: card.querySelectorAll(".agy-provider-row").length,
          hasEmptyHint: Boolean(card.querySelector(".agy-provider-empty")),
        };
      });

      // Toggle Claude off and verify persistence + visual dim attribute
      const claudeCard = accountsView?.querySelector('.agy-provider-card[data-provider-id="claude"]');
      const claudeToggle = claudeCard?.querySelector('input[type="checkbox"][role="switch"]');
      if (claudeToggle) {
        claudeToggle.click();
      }
      const claudeDisabledAttr = claudeCard?.dataset.providerEnabled === "false";
      const storedEnabledMap = JSON.parse(localStorage.getItem("agy.providerEnabled.v1") || "{}");
      if (claudeToggle) {
        claudeToggle.click(); // restore
      }

      const expectedOrder = ["antigravity", "claude", "aistudio", "chatgpt"];
      const allProvidersOk =
        providerSummary.length === 4 &&
        providerSummary.every((p, idx) => p.id === expectedOrder[idx] && p.sameLine && p.listBelowHeader) &&
        providerSummary.find((p) => p.id === "chatgpt")?.hasOpenAiSvg === true &&
        providerSummary.find((p) => p.id === "claude")?.rows === 1 &&
        providerSummary.find((p) => p.id === "aistudio")?.hasEmptyHint === true;

      return {
        pickerModelCount: pickerModels.length,
        pickerHasOpenAiSvg,
        selectedChatGptModel,
        usagePanelFound: Boolean(usagePanel),
        usageHasLogo,
        usageHasPlan,
        usageHasBar,
        usageChips,
        providerSummary,
        claudeDisabledAttr,
        claudePersistedOff: storedEnabledMap.claude === false,
        allProvidersOk,
        pass:
          pickerModels.length >= 2 &&
          pickerHasOpenAiSvg &&
          selectedChatGptModel === "gpt-5.2" &&
          Boolean(usagePanel) &&
          usageHasLogo &&
          usageHasPlan &&
          usageHasBar &&
          usageChips >= 2 &&
          claudeDisabledAttr &&
          storedEnabledMap.claude === false &&
          allProvidersOk,
      };
    })()`);
    report.checks.check14_unifiedAccountsAndChatGpt = check14;

    // Collect any late console errors / exceptions
    for (const ev of cdp.events) {
      if (ev.method === "Runtime.exceptionThrown") {
        const msg = ev.params?.exceptionDetails?.text || JSON.stringify(ev.params);
        if (!report.pageExceptions.includes(msg)) report.pageExceptions.push(msg);
      } else if (ev.method === "Runtime.consoleAPICalled" && ev.params?.type === "error") {
        const msg = (ev.params.args || []).map((a) => a.value ?? a.description).join(" ");
        if (!report.consoleErrors.includes(msg)) report.consoleErrors.push(msg);
      }
    }

    console.log(JSON.stringify(report, null, 2));
  } finally {
    cdp?.close();
    brave.kill("SIGKILL");
    server.closeAllConnections?.();
    server.close();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("E2E visual check failed:", err);
  process.exit(1);
});
