import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  discoverClaudeX11Displays,
  ensureClaudeDesktopIsolatedProfile,
  findClaudeDesktopMainProcesses,
  inspectClaudeDesktopDisplay,
  parseX11WindowPids,
  planClaudeDesktopLaunch,
} from "../patches/claude/desktopLaunch.mjs";

const example = [
  "0x00200002  0 2918139 devbox Claude",
  "0x03000000  0 1923170 devbox Another Window",
  "0x00300010  0 2918139 devbox Another Claude Window",
].join("\n");

function fakeProbe(opts = {}) {
  const displays = opts.displays ?? [":10", ":11.0"];
  const processes = opts.processes ?? [{ pid: 2918139, executable: "/usr/lib/claude-desktop/claude" }];
  const map = opts.map ?? { ":10": example, ":11": "0x00e00003  0 1262512 devbox xfce4-panel\n" };
  return inspectClaudeDesktopDisplay({
    platform: "linux", display: opts.display ?? ":11.0", displays, processes,
    queryWindows: (display) => Object.hasOwn(map, display) ? map[display] : null,
  });
}

test("window probe uses only PID-bearing wmctrl records, not text in window titles", () => {
  assert.deepEqual(parseX11WindowPids(example), [2918139, 1923170]);
  assert.deepEqual(parseX11WindowPids("0x00000011 0 not-a-pid devbox Claude\n"), []);
});

test("Claude X11 sessions are discovered read-only from loginctl and ignore other users", () => {
  const calls = [];
  const displays = discoverClaudeX11Displays({
    uid: 1000,
    display: ":11.0",
    runReadOnly: (command, args) => {
      calls.push([command, ...args]);
      if (args[0] === "list-sessions") return "c45 1000 dev - ...\nc89 1000 dev - ...\nc66 0 root - ...\n";
      if (args[1] === "c45") return "Type=x11\nDisplay=:10\n";
      if (args[1] === "c89") return "Type=x11\nDisplay=:11\n";
      throw new Error("Unexpected command");
    },
  });
  assert.deepEqual(displays, [":11", ":10"]);
  assert.equal(calls.some((args) => args.includes("c66")), false);
});

test("cross-display Claude singleton is detected and normal launch is blocked", () => {
  const diag = fakeProbe();
  assert.equal(diag.status, "cross-display-singleton");
  assert.equal(diag.targetDisplay, ":11");
  assert.deepEqual(diag.windows, [{ pid: 2918139, display: ":10" }]);
  const plan = planClaudeDesktopLaunch({ inspection: diag });
  assert.equal(plan.action, "blocked");
  assert.equal(plan.blocked, true);
  assert.match(plan.reason, /different X11 display/);
  assert.equal(plan.args, undefined);
});

test("same display or no running instance preserves normal launch", () => {
  const here = fakeProbe({ map: { ":10": "", ":11": example } });
  assert.equal(here.status, "same-display-instance");
  const same = planClaudeDesktopLaunch({ inspection: here, args: ["claude://claude.ai/new"] });
  assert.equal(same.action, "normal");
  assert.deepEqual(same.args, ["claude://claude.ai/new"]);
  const alone = fakeProbe({ processes: [] });
  assert.equal(alone.status, "no-running-instance");
  assert.equal(planClaudeDesktopLaunch({ inspection: alone }).action, "normal");
});

test("unverified X11 windows fail closed; no risky silent launch", () => {
  const diag = fakeProbe({ map: { ":10": null, ":11": "" } });
  assert.equal(diag.status, "instance-display-unknown");
  assert.deepEqual(diag.unverifiedDisplays, [":10"]);
  const plan = planClaudeDesktopLaunch({ inspection: diag });
  assert.equal(plan.action, "blocked");
  assert.match(plan.reason, /could not be verified/);
  assert.equal(planClaudeDesktopLaunch({ inspection: fakeProbe({ display: "wayland-0" }) }).blocked, true);
});

test("isolated profile is strictly opt-in and returns a plan without spawning any app", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-display-test-"));
  try {
    const diag = fakeProbe();
    const profile = path.join(root, ".config", "Claude-agentic-displays", "x11-11");
    const plan = planClaudeDesktopLaunch({ inspection: diag, allowSeparateProfile: true, home: root });
    assert.equal(plan.action, "isolated-unverified");
    assert.equal(plan.profileDir, profile);
    assert.deepEqual(plan.args, [`--user-data-dir=${profile}`]);
    assert.match(plan.warning, /not been live-verified/);
    assert.equal(fs.existsSync(profile), false, "planning is read-only");
    assert.equal(fs.existsSync(path.join(root, ".config", "Claude")), false);
    assert.equal(ensureClaudeDesktopIsolatedProfile(plan), profile);
    if (process.platform !== "win32") assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
    assert.equal(fs.existsSync(path.join(root, ".config", "Claude")), false);
    assert.throws(() => planClaudeDesktopLaunch({
      inspection: diag, allowSeparateProfile: true,
      profileDir: path.join(root, ".config", "Claude"), home: root,
    }), /Refusing to use/);
    assert.throws(() => planClaudeDesktopLaunch({ inspection: diag, args: ["--user-data-dir=/tmp/elsewhere"] }), /explicit launch plan/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("unsafe existing isolated profile dir is never silently chmodded or overwritten", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-display-test-"));
  try {
    const profile = path.join(root, "profile");
    fs.mkdirSync(profile, { mode: 0o755 });
    const plan = planClaudeDesktopLaunch({ inspection: fakeProbe(), allowSeparateProfile: true, profileDir: profile, home: root });
    assert.throws(() => ensureClaudeDesktopIsolatedProfile(plan), /private non-symlink/);
    if (process.platform !== "win32") assert.equal(fs.statSync(profile).mode & 0o777, 0o755);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("procfs discovery returns main Claude Desktop process only, with no args or secrets", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-proc-test-"));
  const init = (pid, cmd, exe) => {
    const dir = path.join(root, String(pid));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "cmdline"), Buffer.from(cmd.join("\0") + "\0"));
    fs.symlinkSync(exe, path.join(dir, "exe"));
  };
  try {
    init(2918139, ["/usr/lib/claude-desktop/claude", "--password-store=gnome-libsecret"], "/usr/lib/claude-desktop/claude");
    init(2918150, ["/usr/lib/claude-desktop/claude", "--type=zygote"], "/usr/lib/claude-desktop/claude");
    init(2918276, ["/usr/lib/claude-desktop/claude --type=gpu-process --ozone-platform=x11"], "/usr/lib/claude-desktop/claude");
    init(99, ["/home/dev/.local/bin/claude", "--print"], "/home/dev/.local/bin/claude");
    assert.deepEqual(findClaudeDesktopMainProcesses({ procDir: root }), [{ pid: 2918139, executable: "/usr/lib/claude-desktop/claude" }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
