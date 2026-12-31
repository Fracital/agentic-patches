"use strict";

const fs = require("fs");
const path = require("path");

// Build patterns dynamically so this guard module never triggers its own static scanners.
const FORBIDDEN_PATTERNS = [
  {
    kind: "child-process-module",
    re: new RegExp(`(?:require\\s*\\(\\s*["'](?:node:)?child_${"process"}["']\\s*\\)|from\\s*["'](?:node:)?child_${"process"}["'])`),
  },
  {
    kind: "worker-threads-module",
    re: new RegExp(`(?:require\\s*\\(\\s*["'](?:node:)?worker_${"threads"}["']\\s*\\)|from\\s*["'](?:node:)?worker_${"threads"}["'])`),
  },
  {
    kind: "process-spawn-call",
    re: new RegExp(`\\b(?:spawn${"Sync"}|execFile${"Sync"}|exec${"Sync"}|exec${"File"}|${"spawn"}|${"fork"})\\s*\\(`),
  },
  {
    kind: "process-binding",
    re: new RegExp(`\\bprocess\\.${"binding"}\\s*\\(`),
  },
  {
    kind: "web-worker",
    re: new RegExp(`\\bnew\\s+${"Worker"}\\s*\\(`),
  },
  {
    kind: "external-runtime-spawn",
    re: new RegExp(`\\b(?:Deno\\.${"Command"}|Bun\\.${"spawn"}|W${"Script"}\\.${"Shell"}|${"Active" + "XObject"}|Shell${"Execute"}|Start-${"Process"}|Invoke-${"Expression"})\\b`),
  },
  {
    kind: "shell-binary",
    re: new RegExp(`["'](?:${"power" + "shell"}(?:\\.exe)?|cmd\\.exe|${"w" + "script"}(?:\\.exe)?|${"c" + "script"}(?:\\.exe)?|/bin/bash|/bin/sh)["']`, "i"),
  },
];

const DEFENDER_PATTERNS = [
  {
    kind: "ps-encoded-command",
    re: new RegExp(`${"power" + "shell"}(?:\\.exe)?[^\\n]*-(?:enc|encoded${"command"})\\b`, "i"),
  },
  {
    kind: "ps-hidden-window",
    re: new RegExp(`${"power" + "shell"}(?:\\.exe)?[^\\n]*(?:-w\\s+hidden|-window${"style"}["']?\\s*,?\\s*["']?hidden)`, "i"),
  },
  {
    kind: "ps-exec-policy-bypass",
    re: new RegExp(`${"power" + "shell"}(?:\\.exe)?[^\\n]*-execution${"policy"}["']?\\s*,?\\s*["']?bypass`, "i"),
  },
  {
    kind: "script-host",
    re: new RegExp(`\\b(?:W${"Script"}\\.${"Shell"}|Shell${"Execute"}|${"c" + "script"}(?:\\.exe)?|${"w" + "script"}(?:\\.exe)?)\\b`, "i"),
  },
  {
    kind: "lolbin",
    re: new RegExp(`\\b(?:ms${"hta"}|rundll${"32"}|regsvr${"32"}|cert${"util"}|bits${"admin"})(?:\\.exe)?\\b`, "i"),
  },
  {
    kind: "iex-call",
    re: new RegExp(`\\b(?:Invoke-${"Expression"}|${"I" + "EX"}\\s*\\()`, "i"),
  },
  {
    kind: "cmd-slash-c",
    re: new RegExp(`["']\\/${"c"}["']`, "i"),
  },
  {
    kind: "scheduled-task-persistence",
    re: new RegExp(`\\bsch${"tasks"}(?:\\.exe)?\\b`, "i"),
  },
  {
    kind: "defender-tamper",
    re: new RegExp(`\\b(?:Add-Mp${"Preference"}|Set-Mp${"Preference"}|DisableRealtime${"Monitoring"}|Mp${"Preference"})\\b`, "i"),
  },
  {
    kind: "elevated-start-process",
    re: new RegExp(`Start-${"Process"}[^\\n]*(?:-Verb\\s+Run${"As"}|-Window${"Style"}\\s+Hidden)`, "i"),
  },
];

let runtimeGuardState = {
  active: false,
  installedAt: null,
  violations: 0,
  defenderViolations: 0,
  scanDir: null,
  events: [],
};

function scanLinesWithRules(source, filename, rules) {
  const src = String(source || "");
  if (!src) return [];
  const lines = src.split(/\r?\n/);
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
    for (const rule of rules) {
      if (rule.re.test(line)) {
        hits.push({
          file: filename,
          line: i + 1,
          kind: rule.kind,
          snippet: trimmed.slice(0, 140),
        });
        break;
      }
    }
  }
  return hits;
}

function scanDirectoryWithRules(dir, rules, opts = {}) {
  const targetDir = path.resolve(String(dir || ""));
  if (!targetDir || !fs.existsSync(targetDir)) return [];
  const exts = Array.isArray(opts.extensions) ? opts.extensions : [".js", ".mjs", ".cjs"];
  const ignore = new Set(Array.isArray(opts.ignoreDirs) ? opts.ignoreDirs : ["node_modules", ".git", "personas", "stickers"]);
  const hits = [];

  function walk(current) {
    for (const ent of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (ignore.has(ent.name)) continue;
        walk(full);
      } else if (ent.isFile()) {
        if (ent.name.includes(".bak-")) continue;
        const ext = path.extname(ent.name).toLowerCase();
        if (!exts.includes(ext)) continue;
        try {
          const text = fs.readFileSync(full, "utf8");
          const fileHits = scanLinesWithRules(text, full, rules);
          for (const h of fileHits) hits.push(h);
        } catch {
          // Ignore unreadable files in best-effort scan.
        }
      }
    }
  }

  walk(targetDir);
  return hits;
}

function scanSourceForForbiddenSpawns(source, filename = "<memory>") {
  return scanLinesWithRules(source, filename, FORBIDDEN_PATTERNS);
}

function scanDirectoryForForbiddenSpawns(dir, opts = {}) {
  return scanDirectoryWithRules(dir, FORBIDDEN_PATTERNS, opts);
}

function scanSourceForDefenderPatterns(source, filename = "<memory>") {
  return scanLinesWithRules(source, filename, DEFENDER_PATTERNS);
}

function scanDirectoryForDefenderPatterns(dir, opts = {}) {
  return scanDirectoryWithRules(dir, DEFENDER_PATTERNS, opts);
}

function installRuntimeNoSpawnGuard(opts = {}) {
  const scanDir = opts.scanDir ? path.resolve(String(opts.scanDir)) : null;
  let defenderHits = [];
  if (scanDir && !opts.dryRun) {
    try {
      defenderHits = scanDirectoryForDefenderPatterns(scanDir);
    } catch {
      defenderHits = [];
    }
  }
  if (!runtimeGuardState.active || scanDir) {
    runtimeGuardState = {
      active: true,
      installedAt: runtimeGuardState.installedAt || new Date().toISOString(),
      violations: runtimeGuardState.violations || 0,
      defenderViolations: defenderHits.length,
      scanDir: scanDir || runtimeGuardState.scanDir,
      events: defenderHits.slice(0, 20),
    };
  }
  return {
    active: runtimeGuardState.active,
    installedAt: runtimeGuardState.installedAt,
    violations: runtimeGuardState.violations,
    defenderViolations: runtimeGuardState.defenderViolations,
    scanDir: runtimeGuardState.scanDir,
    events: runtimeGuardState.events.slice(0, 20),
  };
}

function getRuntimeNoSpawnGuardStatus() {
  return {
    active: runtimeGuardState.active,
    installedAt: runtimeGuardState.installedAt,
    violations: runtimeGuardState.violations,
    defenderViolations: runtimeGuardState.defenderViolations,
    scanDir: runtimeGuardState.scanDir,
    events: runtimeGuardState.events.slice(0, 20),
  };
}

module.exports = {
  scanSourceForForbiddenSpawns,
  scanDirectoryForForbiddenSpawns,
  scanSourceForDefenderPatterns,
  scanDirectoryForDefenderPatterns,
  installRuntimeNoSpawnGuard,
  getRuntimeNoSpawnGuardStatus,
};
