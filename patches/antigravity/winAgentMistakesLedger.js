"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const AGENT_MISTAKES_LEDGER_FILENAME = "AGENT_MISTAKES.md";
const PREVENTION_RULES_OPEN_TAG = "<prevention_rules>";
const PREVENTION_RULES_CLOSE_TAG = "</prevention_rules>";
const DEFAULT_PREVENTION_RULE_LIMIT = 5;
const DEFAULT_RULE_MAX_CHARS = 220;
const WIN32_LONG_PATH_THRESHOLD = 248;
const LOCK_RETRY_MAX_ATTEMPTS = 5;
const LOCK_RETRY_BACKOFF_MS = 25;

function cleanSingleLine(value, maxLen = 260) {
  const s = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  if (!maxLen || s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function normalizeToken(value) {
  return String(value == null ? "" : value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parsePositiveInt(value, fallback, min = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.floor(n);
  return rounded >= min ? rounded : fallback;
}

function stripBom(text) {
  const s = String(text == null ? "" : text);
  return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
}

function toWin32LongPath(filePath) {
  const raw = String(filePath || "");
  if (!raw || process.platform !== "win32") return raw;
  if (raw.startsWith("\\\\?\\") || raw.startsWith("\\\\.\\")) return raw;
  const resolved = path.resolve(raw);
  if (resolved.length < WIN32_LONG_PATH_THRESHOLD) return resolved;
  if (resolved.startsWith("\\\\")) {
    return `\\\\?\\UNC\\${resolved.slice(2)}`;
  }
  return `\\\\?\\${resolved}`;
}

function sleepSync(ms) {
  const end = Date.now() + Math.max(1, ms);
  while (Date.now() < end) {
    // Bounded synchronous wait for transient Defender/indexer locks on NTFS.
  }
}

function withWin32LockRetry(fn, opts = {}) {
  const maxAttempts = parsePositiveInt(opts.maxAttempts, LOCK_RETRY_MAX_ATTEMPTS, 1);
  const backoffMs = parsePositiveInt(opts.backoffMs, LOCK_RETRY_BACKOFF_MS, 1);
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return fn(attempt);
    } catch (err) {
      lastErr = err;
      const code = err && err.code ? String(err.code) : "";
      const retryable = code === "EBUSY" || code === "EPERM" || code === "EACCES";
      if (!retryable || attempt >= maxAttempts) throw err;
      sleepSync(backoffMs * attempt);
    }
  }
  throw lastErr;
}

function readUtf8NoBom(filePath, opts = {}) {
  const safePath = toWin32LongPath(filePath);
  return withWin32LockRetry(() => stripBom(fs.readFileSync(safePath, "utf8")), opts);
}

function atomicWriteUtf8NoBom(targetPath, content, opts = {}) {
  const safeTarget = toWin32LongPath(targetPath);
  const dir = path.dirname(safeTarget);
  const body = stripBom(String(content == null ? "" : content));
  const tmpPath = path.join(
    dir,
    `.${path.basename(safeTarget)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  );
  withWin32LockRetry(() => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmpPath, body, "utf8");
    try {
      fs.renameSync(tmpPath, safeTarget);
    } catch (err) {
      try { fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }, opts);
}

function resolveWindowsAppDataDir(opts = {}) {
  const env = opts.env || process.env || {};
  if (typeof env.APPDATA === "string" && env.APPDATA.trim()) return env.APPDATA.trim();
  const home = typeof env.USERPROFILE === "string" && env.USERPROFILE.trim()
    ? env.USERPROFILE.trim()
    : os.homedir();
  return path.join(home, "AppData", "Roaming");
}

function resolveLedgerRoots(opts = {}) {
  const roots = [];
  const seen = new Set();
  const pushUnique = (dir) => {
    if (typeof dir !== "string" || !dir.trim()) return;
    const normalized = path.resolve(dir.trim());
    const key = process.platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) return;
    seen.add(key);
    roots.push(normalized);
  };

  if (typeof opts.workspaceRoot === "string" && opts.workspaceRoot.trim()) {
    pushUnique(opts.workspaceRoot);
  }
  if (Array.isArray(opts.repos)) {
    for (const r of opts.repos) pushUnique(r);
  }

  // If workspaceRoot itself has no AGENT_MISTAKES.md, discover immediate child
  // repo directories containing one so parent-folder invocations still work.
  if (typeof opts.workspaceRoot === "string" && opts.workspaceRoot.trim()) {
    const ws = path.resolve(opts.workspaceRoot.trim());
    const directLedger = path.join(ws, AGENT_MISTAKES_LEDGER_FILENAME);
    if (!fs.existsSync(toWin32LongPath(directLedger))) {
      try {
        for (const entry of fs.readdirSync(toWin32LongPath(ws), { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const child = path.join(ws, entry.name);
          if (fs.existsSync(toWin32LongPath(path.join(child, AGENT_MISTAKES_LEDGER_FILENAME)))) {
            pushUnique(child);
          }
        }
      } catch {
        // Unreadable workspace directory; leave discovered list as-is.
      }
    }
  }
  return roots;
}

function formatMistakeLedgerEntry(entry) {
  const e = entry && typeof entry === "object" ? entry : {};
  const date = cleanSingleLine(e.date || new Date().toISOString().slice(0, 10), 20);
  const title = cleanSingleLine(e.title || e.whatWentWrong || "Worker efficiency failure", 120);
  const lines = [
    `## ${date} | ${title}`,
    `- Date: ${date}`,
    `- What went wrong: ${cleanSingleLine(e.whatWentWrong || title, 260)}`,
    `- Symptom: ${cleanSingleLine(e.symptom || "Tripped policer threshold.", 220)}`,
    `- Root cause: ${cleanSingleLine(e.rootCause || "Unrecorded root cause.", 220)}`,
    `- Fix or rule: ${cleanSingleLine(e.fixOrRule || "Follow bounded execution rules.", 220)}`,
    `- Prevention: ${cleanSingleLine(e.prevention || e.fixOrRule || "Avoid repeating this failure mode.", 220)}`,
  ];
  if (e.taskType) {
    lines.push(`- Task type: ${cleanSingleLine(e.taskType, 64)}`);
  }
  return `${lines.join("\n")}\n`;
}

function appendMistakeToLedger(workspaceRoot, entry, opts = {}) {
  const root = typeof workspaceRoot === "string" && workspaceRoot.trim() ? workspaceRoot.trim() : "";
  if (!root) {
    return {
      ok: false,
      ledgerPath: "",
      appended: false,
      warning: `Could not write ${AGENT_MISTAKES_LEDGER_FILENAME}: no workspace root provided; continuing without ledger write.`,
    };
  }
  const ledgerPath = path.join(path.resolve(root), AGENT_MISTAKES_LEDGER_FILENAME);
  const formatted = formatMistakeLedgerEntry(entry);

  try {
    let existing = "";
    if (fs.existsSync(toWin32LongPath(ledgerPath))) {
      existing = readUtf8NoBom(ledgerPath, opts);
    }
    const dedupeNeedle = `- What went wrong: ${cleanSingleLine(entry?.whatWentWrong || "", 260)}`;
    const symptomNeedle = `- Symptom: ${cleanSingleLine(entry?.symptom || "", 220)}`;
    if (existing && dedupeNeedle.length > 20 && existing.includes(dedupeNeedle) && existing.includes(symptomNeedle)) {
      return { ok: true, ledgerPath, appended: false, duplicate: true, warning: "" };
    }
    const prefix = !existing
      ? `# ${AGENT_MISTAKES_LEDGER_FILENAME}\n\n`
      : existing.endsWith("\n\n")
        ? ""
        : existing.endsWith("\n")
          ? "\n"
          : "\n\n";
    atomicWriteUtf8NoBom(ledgerPath, `${existing}${prefix}${formatted}`, opts);
    return { ok: true, ledgerPath, appended: true, duplicate: false, warning: "" };
  } catch (err) {
    const code = err && err.code ? err.code : "ERR";
    const msg = cleanSingleLine(err?.message || String(err), 160);
    return {
      ok: false,
      ledgerPath,
      appended: false,
      warning: `Could not write ${AGENT_MISTAKES_LEDGER_FILENAME} (${ledgerPath}, ${code}: ${msg}); continuing without ledger write.`,
    };
  }
}

function parseMistakesLedger(markdownText) {
  const text = stripBom(String(markdownText || "")).replace(/\r\n/g, "\n");
  if (!text.trim()) return [];
  const entries = [];
  const sections = text.split(/\n(?=##\s+)/);
  for (const rawSection of sections) {
    const section = rawSection.trim();
    if (!section.startsWith("## ")) continue;
    const lines = section.split("\n");
    const heading = lines[0].replace(/^##\s+/, "").trim();
    const parts = heading.split("|").map((s) => s.trim());
    const entry = {
      date: parts[0] && /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) ? parts[0] : "",
      title: parts.length > 1 ? parts.slice(1).join(" | ") : heading,
      whatWentWrong: "",
      symptom: "",
      rootCause: "",
      fixOrRule: "",
      prevention: "",
      taskType: "",
    };
    for (let i = 1; i < lines.length; i += 1) {
      const m = lines[i].match(/^-\s+([^:]+):\s*(.+)$/);
      if (!m) continue;
      const key = m[1].trim().toLowerCase();
      const val = m[2].trim();
      if (key === "date") entry.date = val;
      else if (key === "what went wrong") entry.whatWentWrong = val;
      else if (key === "symptom") entry.symptom = val;
      else if (key === "root cause") entry.rootCause = val;
      else if (key === "fix or rule" || key === "fix" || key === "rule") entry.fixOrRule = val;
      else if (key === "prevention") entry.prevention = val;
      else if (key === "task type" || key === "task") entry.taskType = val;
    }
    if (entry.whatWentWrong || entry.prevention || entry.fixOrRule) {
      entries.push(entry);
    }
  }
  return entries;
}

function readMistakesLedger(workspaceRoot, opts = {}) {
  if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) return [];
  const ledgerPath = path.join(path.resolve(workspaceRoot.trim()), AGENT_MISTAKES_LEDGER_FILENAME);
  try {
    if (!fs.existsSync(toWin32LongPath(ledgerPath))) return [];
    const raw = readUtf8NoBom(ledgerPath, opts);
    return parseMistakesLedger(raw);
  } catch {
    return [];
  }
}

function tokenizeForRelevance(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3)
  );
}

function selectRelevantPreventionRules(entries, opts = {}) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) return [];
  const limit = parsePositiveInt(opts.limit, DEFAULT_PREVENTION_RULE_LIMIT, 1);
  const targetTaskType = normalizeToken(opts.taskType || "");
  const targetRole = normalizeToken(opts.role || "");
  const queryTokens = tokenizeForRelevance(`${opts.taskType || ""} ${opts.role || ""} ${opts.briefText || ""}`);

  const scored = list.map((entry, idx) => {
    const ruleText = cleanSingleLine(entry.prevention || entry.fixOrRule || "", DEFAULT_RULE_MAX_CHARS);
    if (!ruleText) return null;
    let score = 0;
    const entryTaskType = normalizeToken(entry.taskType || "");
    if (targetTaskType && entryTaskType && entryTaskType === targetTaskType) score += 10;
    if (targetRole && entryTaskType && entryTaskType === targetRole) score += 6;
    const entryTokens = tokenizeForRelevance(`${entry.taskType || ""} ${entry.title || ""} ${entry.whatWentWrong || ""} ${ruleText}`);
    for (const tok of queryTokens) {
      if (entryTokens.has(tok)) score += 1;
    }
    return { ruleText, score, idx };
  }).filter(Boolean);

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.idx - a.idx));

  const out = [];
  const seen = new Set();
  for (const item of scored) {
    const key = item.ruleText.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item.ruleText);
    if (out.length >= limit) break;
  }
  return out;
}

function buildPreventionRulesBlock(rules) {
  const list = Array.isArray(rules) ? rules.map((r) => cleanSingleLine(r, DEFAULT_RULE_MAX_CHARS)).filter(Boolean) : [];
  if (list.length === 0) return "";
  return [
    PREVENTION_RULES_OPEN_TAG,
    `## Prevention rules from ${AGENT_MISTAKES_LEDGER_FILENAME}`,
    ...list.map((r) => `- ${r}`),
    PREVENTION_RULES_CLOSE_TAG,
  ].join("\n");
}

function injectPreventionRulesIntoBrief(briefText, opts = {}) {
  const text = String(briefText == null ? "" : briefText).trim();
  if (text.includes(PREVENTION_RULES_OPEN_TAG)) return text;

  let entries = Array.isArray(opts.entries) ? opts.entries : null;
  if (!entries) {
    const roots = resolveLedgerRoots(opts);
    entries = [];
    for (const root of roots) {
      entries.push(...readMistakesLedger(root, opts));
    }
  }

  const rules = selectRelevantPreventionRules(entries, {
    taskType: opts.taskType,
    role: opts.role,
    briefText: text,
    limit: opts.limit,
  });
  const block = buildPreventionRulesBlock(rules);
  if (!block) return text;
  return text ? `${block}\n\n${text}` : block;
}

module.exports = {
  AGENT_MISTAKES_LEDGER_FILENAME,
  PREVENTION_RULES_OPEN_TAG,
  PREVENTION_RULES_CLOSE_TAG,
  DEFAULT_PREVENTION_RULE_LIMIT,
  DEFAULT_RULE_MAX_CHARS,
  WIN32_LONG_PATH_THRESHOLD,
  stripBom,
  toWin32LongPath,
  withWin32LockRetry,
  readUtf8NoBom,
  atomicWriteUtf8NoBom,
  resolveWindowsAppDataDir,
  resolveLedgerRoots,
  formatMistakeLedgerEntry,
  appendMistakeToLedger,
  parseMistakesLedger,
  readMistakesLedger,
  selectRelevantPreventionRules,
  buildPreventionRulesBlock,
  injectPreventionRulesIntoBrief,
};
