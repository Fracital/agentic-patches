#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEDGER_START = "<!-- LEDGER:START -->";
const LEDGER_END = "<!-- LEDGER:END -->";
const MAX_AGENTS_LINES = 120;
const LOCK_TIMEOUT_MS = 5000;
const STALE_LOCK_MS = 30000;
const VALID_KINDS = new Set(["bottleneck", "optimization", "navigation", "anti-pattern"]);
const FORBIDDEN_PUNCT_RE = /[\u2014\u2013\u201C\u201D\u2018\u2019\u2026]/;

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, Math.max(1, Math.floor(ms)));
}

function parseArgs(argv) {
  const cmd = argv[0] || "";
  const flags = {};
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { cmd, flags };
}

function acquireLock(lockPath) {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  while (true) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      fs.writeFileSync(fd, `${process.pid} ${Date.now()}\n`, "utf8");
      return fd;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > STALE_LOCK_MS) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch (statErr) {
        if (statErr?.code === "ENOENT") continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out acquiring lock ${lockPath} after ${LOCK_TIMEOUT_MS}ms`);
      }
      sleepSync(15 + Math.floor(Math.random() * 45));
    }
  }
}

function releaseLock(lockPath, fd) {
  try {
    if (typeof fd === "number") fs.closeSync(fd);
  } catch {}
  try {
    fs.unlinkSync(lockPath);
  } catch {}
}

function withLock(lockPath, fn) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const fd = acquireLock(lockPath);
  try {
    return fn();
  } finally {
    releaseLock(lockPath, fd);
  }
}

function atomicWriteFile(filePath, content, mode = 0o644) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`,
  );
  try {
    fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

function normalizeRule(s) {
  return String(s || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function assertPlainAsciiPunct(value, label) {
  if (FORBIDDEN_PUNCT_RE.test(value)) {
    throw new Error(`${label} contains forbidden non-ASCII punctuation (em/en dash, curly quote, or ellipsis)`);
  }
}

function readLedger(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return [];
  const raw = fs.readFileSync(ledgerPath, "utf8");
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object" && obj.rule) out.push(obj);
    } catch {}
  }
  return out;
}

function writeLedger(ledgerPath, entries) {
  const text = entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : "");
  atomicWriteFile(ledgerPath, text, 0o600);
}

function formatEntryLine(entry) {
  const refs = [];
  if (entry.conv) refs.push(entry.conv);
  if (entry.seq) refs.push(entry.seq);
  const refPart = refs.length ? ` (${refs.join(", ")})` : "";
  return `- \`[${entry.project}]\` \`${entry.kind}\`${refPart}: ${entry.rule} [id:${entry.id}]`;
}

function renderAgentsMd(agentsPath, entries) {
  const existing = fs.existsSync(agentsPath)
    ? fs.readFileSync(agentsPath, "utf8")
    : `# Blunt Rotation Smokers: AGENTS.md\n\n${LEDGER_START}\n${LEDGER_END}\n`;
  const startIdx = existing.indexOf(LEDGER_START);
  const endIdx = existing.indexOf(LEDGER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing or malformed ${LEDGER_START} / ${LEDGER_END} markers in ${agentsPath}`);
  }
  const before = existing.slice(0, startIdx + LEDGER_START.length);
  const after = existing.slice(endIdx);
  const baseLineCount = `${before}\n\n${after}`.split(/\r?\n/).length;
  const maxDisplayed = Math.max(1, MAX_AGENTS_LINES - baseLineCount);
  const active = entries.filter((e) => e.active !== false);
  const displayed = active.slice(-maxDisplayed);
  const body = displayed.length
    ? `\n${displayed.map(formatEntryLine).join("\n")}\n`
    : "\n- (no active ledger entries yet)\n";
  const next = `${before}${body}${after}`;
  if (FORBIDDEN_PUNCT_RE.test(next)) {
    throw new Error(`Rendered ${agentsPath} contains forbidden non-ASCII punctuation`);
  }
  atomicWriteFile(agentsPath, next, 0o644);
  return { displayedCount: displayed.length, activeCount: active.length, lines: next.split(/\r?\n/).length };
}

function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  const dir = path.resolve(typeof flags.dir === "string" ? flags.dir : __dirname);
  const agentsPath = path.join(dir, "AGENTS.md");
  const ledgerPath = path.join(dir, "ledger.jsonl");
  const lockPath = path.join(dir, ".agents-md.lock");

  if (cmd === "add") {
    const project = String(flags.project || "").trim();
    const conv = String(flags.conv || "").trim();
    const seq = String(flags.seq || "").trim();
    const kind = String(flags.kind || "optimization").trim().toLowerCase();
    const rule = String(flags.rule || "").replace(/\s+/g, " ").trim();
    if (!project || !rule) {
      throw new Error("add requires --project and --rule");
    }
    if (!VALID_KINDS.has(kind)) {
      throw new Error(`Invalid --kind "${kind}". Expected one of: ${[...VALID_KINDS].join(", ")}`);
    }
    assertPlainAsciiPunct(project, "--project");
    assertPlainAsciiPunct(rule, "--rule");
    assertPlainAsciiPunct(seq, "--seq");

    const result = withLock(lockPath, () => {
      const entries = readLedger(ledgerPath);
      const normKey = `${project.toLowerCase()}::${normalizeRule(rule)}`;
      const dup = entries.find(
        (e) => e.active !== false && `${String(e.project || "").toLowerCase()}::${normalizeRule(e.rule)}` === normKey,
      );
      if (dup) {
        const render = renderAgentsMd(agentsPath, entries);
        return { ok: true, duplicate: true, entry: dup, ...render };
      }
      const id = crypto.randomBytes(4).toString("hex");
      const entry = {
        id,
        ts: new Date().toISOString(),
        project,
        conv,
        seq,
        kind,
        rule,
        active: true,
      };
      entries.push(entry);
      const line = `${JSON.stringify(entry)}\n`;
      if (!fs.existsSync(ledgerPath)) {
        fs.writeFileSync(ledgerPath, line, { encoding: "utf8", mode: 0o600 });
      } else {
        fs.appendFileSync(ledgerPath, line, { encoding: "utf8", mode: 0o600 });
      }
      const render = renderAgentsMd(agentsPath, entries);
      return { ok: true, duplicate: false, entry, ...render };
    });
    console.log(JSON.stringify(result));
    return;
  }

  if (cmd === "prune") {
    const id = String(flags.id || "").trim();
    if (!id) throw new Error("prune requires --id");
    const result = withLock(lockPath, () => {
      const entries = readLedger(ledgerPath);
      let found = false;
      for (const e of entries) {
        if (e.id === id && e.active !== false) {
          e.active = false;
          e.prunedAt = new Date().toISOString();
          found = true;
        }
      }
      if (!found) {
        return { ok: false, error: `Active entry not found: ${id}` };
      }
      writeLedger(ledgerPath, entries);
      const render = renderAgentsMd(agentsPath, entries);
      return { ok: true, prunedId: id, ...render };
    });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exit(1);
    return;
  }

  if (cmd === "list") {
    const projectFilter = typeof flags.project === "string" ? flags.project.trim().toLowerCase() : "";
    const entries = readLedger(ledgerPath).filter((e) => {
      if (e.active === false) return false;
      if (projectFilter && String(e.project || "").toLowerCase() !== projectFilter) return false;
      return true;
    });
    console.log(JSON.stringify({ ok: true, count: entries.length, entries }, null, 2));
    return;
  }

  console.error(
    'Usage: update-agents-md.mjs <add|prune|list> [--dir <path>] [--project <name>] [--conv <id>] [--seq <seq>] [--kind <bottleneck|optimization|navigation|anti-pattern>] [--rule "<text>"] [--id <id>]',
  );
  process.exit(2);
}

main();
