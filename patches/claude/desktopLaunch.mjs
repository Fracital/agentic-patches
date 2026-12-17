import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * Read-only Linux X11 preflight for Claude Desktop's single-instance launcher.
 *
 * A running Electron instance can own ~/.config/Claude's SingletonSocket on
 * DISPLAY=:10 while the user's active desktop is DISPLAY=:11. A normal launch
 * then activates a window on the former X server and immediately quits. This
 * module prevents callers from mistaking that outcome for a visible launch.
 * It never stops processes, deletes singleton files, or rewrites app.asar.
 */

const DEFAULT_EXECUTABLE = "/usr/lib/claude-desktop/claude";

function normalizedDisplay(value) {
  if (typeof value !== "string") return null;
  const match = /^:(\d{1,4})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return match ? `:${Number(match[1])}` : null;
}

function uniqueDisplays(values) {
  return [...new Set(values.map(normalizedDisplay).filter(Boolean))];
}

/** Parse only X11 window IDs and PIDs; window titles never enter diagnostics. */
export function parseX11WindowPids(stdout) {
  const pids = new Set();
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const match = /^\s*0x[\da-f]+\s+-?\d+\s+(\d+)(?:\s|$)/i.exec(line);
    if (match) pids.add(Number(match[1]));
  }
  return [...pids];
}

/** Return only main-process identity, never command-line secrets or environment. */
export function findClaudeDesktopMainProcesses(opts = {}) {
  const procDir = opts.procDir || "/proc";
  const io = opts.fs || fs;
  const uid = opts.uid ?? process.getuid?.();
  let dirs;
  try { dirs = io.readdirSync(procDir, { withFileTypes: true }); }
  catch { return []; }
  const result = [];
  for (const dir of dirs) {
    if (!/^\d+$/.test(dir.name)) continue;
    const pid = Number(dir.name);
    const base = path.join(procDir, dir.name);
    try {
      if (uid !== undefined && io.statSync(base).uid !== uid) continue;
      const argv = io.readFileSync(path.join(base, "cmdline")).toString("utf8").split("\0").filter(Boolean);
      if (!argv.length) continue;
      // Chromium rewrites argv in procfs into ONE space-separated process
      // title. Check both genuine argv and the overwritten title, otherwise
      // zygotes, renderers and utility processes look like main instances.
      if (/(?:^|\s)--type(?:=|\s)/.test(argv.join(" "))) continue;
      const exe = io.readlinkSync(path.join(base, "exe")).replace(/ \(deleted\)$/, "");
      if (!/\/claude-desktop\/claude$/.test(exe)) continue;
      result.push({ pid, executable: exe });
    } catch { /* Processes can exit while we inspect procfs. */ }
  }
  return result.sort((a, b) => a.pid - b.pid);
}

function runReadOnly(binary, args, opts = {}) {
  try {
    return execFileSync(binary, args, {
      encoding: "utf8",
      timeout: 1_500,
      maxBuffer: 512 * 1024,
      ...opts,
    });
  } catch { return null; }
}

/** Limit probes to this user's X11 login sessions, not all X sockets. */
export function discoverClaudeX11Displays(opts = {}) {
  const uid = String(opts.uid ?? process.getuid?.() ?? "");
  const run = opts.runReadOnly || runReadOnly;
  const listing = run("loginctl", ["list-sessions", "--no-legend"]);
  const displays = [];
  if (typeof listing === "string") {
    for (const line of listing.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 3 || parts[1] !== uid || !/^[\w-]{1,60}$/.test(parts[0])) continue;
      const detail = run("loginctl", ["show-session", parts[0], "-p", "Type", "-p", "Display"]);
      if (typeof detail !== "string" || !/^Type=x11$/m.test(detail)) continue;
      const display = /^Display=(.+)$/m.exec(detail)?.[1];
      if (display) displays.push(display);
    }
  }
  const requested = opts.display ?? process.env.DISPLAY;
  return uniqueDisplays([requested, ...displays]).slice(0, 16);
}

/**
 * Enumerate the current display and other login X displays, matching main PIDs.
 * A failed wmctrl query is explicitly "unverified" and is never treated as
 * proof that a process has no window.
 */
export function inspectClaudeDesktopDisplay(opts = {}) {
  const targetDisplay = normalizedDisplay(opts.display ?? process.env.DISPLAY);
  const platform = opts.platform || process.platform;
  const processes = opts.processes ?? findClaudeDesktopMainProcesses(opts);
  const displays = uniqueDisplays(opts.displays ?? discoverClaudeX11Displays({ ...opts, display: targetDisplay }));
  const query = opts.queryWindows || ((display) => runReadOnly("wmctrl", ["-lp"], {
    env: { ...process.env, DISPLAY: display },
  }));
  const knownPids = new Set(processes.map((p) => p.pid));
  const windows = [];
  const unverifiedDisplays = [];

  if (platform !== "linux" || !targetDisplay) {
    return { status: "unsupported-display", targetDisplay, processes, windows, unverifiedDisplays: displays };
  }
  for (const display of uniqueDisplays([targetDisplay, ...displays])) {
    const text = query(display);
    if (typeof text !== "string") { unverifiedDisplays.push(display); continue; }
    for (const pid of parseX11WindowPids(text)) {
      if (knownPids.has(pid)) windows.push({ pid, display });
    }
  }
  const here = windows.some((w) => w.display === targetDisplay);
  const elsewhere = windows.filter((w) => w.display !== targetDisplay);
  const status = processes.length === 0 ? "no-running-instance"
    : elsewhere.length > 0 ? "cross-display-singleton"
      : here ? "same-display-instance" : "instance-display-unknown";
  return { status, targetDisplay, processes, windows, unverifiedDisplays };
}

function safeProfilePath({ profileDir, home, targetDisplay } = {}) {
  const baseHome = home || os.homedir();
  const normalized = normalizedDisplay(targetDisplay);
  if (!normalized) throw new Error("An X11 DISPLAY such as :11 is required for an isolated Claude Desktop profile");
  const candidate = profileDir || path.join(baseHome, ".config", "Claude-agentic-displays", `x11-${normalized.slice(1)}`);
  const resolved = path.resolve(candidate);
  const original = path.resolve(baseHome, ".config", "Claude");
  if (resolved === original || resolved.startsWith(`${original}${path.sep}`) || resolved === path.dirname(original)) {
    throw new Error("Refusing to use or nest a secondary profile inside Claude's primary user data directory");
  }
  return resolved;
}

/**
 * Produces a command plan; never spawns an app or writes to disk.
 *
 * A separate profile is opt-in because it has distinct authentication and
 * settings. `--user-data-dir` is a Chromium/Electron switch but has NOT been
 * live-validated with this installed Claude build; the packaged app explicitly
 * strips the CLAUDE_USER_DATA_DIR environment variable, so never use it.
 */
export function planClaudeDesktopLaunch(opts = {}) {
  const inspection = opts.inspection ?? inspectClaudeDesktopDisplay(opts);
  const executable = opts.executable || DEFAULT_EXECUTABLE;
  const args = Array.isArray(opts.args) ? [...opts.args] : [];
  if (args.some((arg) => /^--user-data-dir(?:=|$)/.test(arg) || /^--no-sandbox(?:=|$)/.test(arg))) {
    throw new Error("Pass Electron profile and safety flags through the explicit launch plan, not arbitrary arguments");
  }

  const blocked = ["cross-display-singleton", "instance-display-unknown", "unsupported-display"].includes(inspection.status);
  if (!blocked) {
    return { action: "normal", blocked: false, executable, args, diagnosis: inspection };
  }
  if (inspection.status === "unsupported-display") {
    return { action: "blocked", blocked: true, executable, diagnosis: inspection, reason: "No supported local X11 display detected" };
  }
  if (!opts.allowSeparateProfile) {
    return {
      action: "blocked", blocked: true, executable, diagnosis: inspection,
      reason: inspection.status === "cross-display-singleton"
        ? "Claude Desktop is already running on a different X11 display; a normal launch only focuses its other-session window"
        : "Claude Desktop is running, but its display could not be verified; refusing a possibly invisible launch",
    };
  }
  const profileDir = safeProfilePath({ profileDir: opts.profileDir, home: opts.home, targetDisplay: inspection.targetDisplay });
  return {
    action: "isolated-unverified", blocked: false, executable,
    args: [`--user-data-dir=${profileDir}`, ...args],
    profileDir, diagnosis: inspection,
    warning: "Separate profile: different login, cookies and settings. This Claude build's support for --user-data-dir has not been live-verified.",
  };
}

/** Opt-in setup for a previously planned isolated command, never an app launch. */
export function ensureClaudeDesktopIsolatedProfile(plan, opts = {}) {
  if (plan?.action !== "isolated-unverified" || !plan.profileDir) {
    throw new Error("An explicitly opted-in isolated Claude Desktop launch plan is required");
  }
  const io = opts.fs || fs;
  io.mkdirSync(plan.profileDir, { recursive: true, mode: 0o700 });
  const info = io.lstatSync(plan.profileDir);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error("Isolated Claude Desktop profile directory must be a private non-symlink directory (0700)");
  }
  return plan.profileDir;
}
