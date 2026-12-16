#!/usr/bin/env node
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { getManager, discoverProfiles } = require("./accountProxy.js");

export async function runAgyAccount(argv = process.argv.slice(2)) {
  const cmd = argv[0] || "status";
  const asJson = argv.includes("--json");
  const mgr = getManager();

  if (cmd === "list" || cmd === "status") {
    const status = mgr.getStatus();
    if (asJson) {
      console.log(JSON.stringify(status, null, 2));
      return 0;
    }
    console.log(`Active profile: ${status.activeProfile}${status.activeEmail ? ` (${status.activeEmail})` : ""}`);
    console.log(`Auto-switch: ${status.autoSwitch ? "on" : "off"} | Mode: ${status.mode}`);
    for (const p of status.profiles) {
      const mark = p.active ? "*" : " ";
      const email = p.email || "(no email)";
      const creds = p.hasCredentials ? "ready" : "missing-creds";
      const cd = p.inCooldown ? ` | cooldown ${p.cooldownRemainingSec}s` : "";
      console.log(`${mark} ${p.name.padEnd(14)} ${email.padEnd(32)} ${creds}${cd}`);
    }
    return 0;
  }

  if (cmd === "current") {
    const disc = discoverProfiles();
    const active = mgr.getActiveProfileName(disc);
    if (asJson) {
      console.log(JSON.stringify({ activeProfile: active }));
    } else {
      console.log(active);
    }
    return 0;
  }

  if (cmd === "switch") {
    const target = argv.slice(1).find((a) => !a.startsWith("-"));
    if (!target) throw new Error("Usage: agy-account switch <profile>");
    const res = await mgr.switchProfile(target);
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Switched active profile to ${res.activeProfile}${res.activeEmail ? ` (${res.activeEmail})` : ""}`);
    }
    return 0;
  }

  if (cmd === "usage") {
    const force = argv.includes("--force");
    const summary = await mgr.getUsageSummary(force);
    console.log(JSON.stringify(summary, null, 2));
    return 0;
  }

  if (cmd === "auto-switch") {
    const val = argv[1];
    if (val !== "on" && val !== "off") {
      throw new Error("Usage: agy-account auto-switch <on|off>");
    }
    const res = mgr.setAutoSwitch(val === "on");
    console.log(`Auto-switch: ${res.autoSwitch ? "on" : "off"}`);
    return 0;
  }

  console.log("Usage: agy-account <status|list|current|switch <name>|usage|auto-switch <on|off>> [--json]");
  return 0;
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isEntry) {
  runAgyAccount().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err.message}`);
      process.exit(1);
    }
  );
}
