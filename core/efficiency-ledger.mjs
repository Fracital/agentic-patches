import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./config.mjs";
import { getConfigDir } from "./platform.mjs";

export const EFFICIENCY_LEDGER_FILENAME = "EFFICIENCY.md";
export const EFFICIENCY_STATE_FILENAME = "efficiency-state.json";
export const LEARNED_RULES_FILENAME = "learned-rules-prompt.md";
export const PROMPT_SNAPSHOTS_DIRNAME = "prompt-snapshots";
export const EFFICIENCY_LOG_FILENAME = "efficiency.log";

export const SUMMARY_START_MARKER = "<!-- AGENTIC_EFFICIENCY_SUMMARY:START -->";
export const SUMMARY_END_MARKER = "<!-- AGENTIC_EFFICIENCY_SUMMARY:END -->";

export const LEARNED_RULES_START_MARKER = "<!-- AGENTIC_EFFICIENCY_RULES:START -->";
export const LEARNED_RULES_END_MARKER = "<!-- AGENTIC_EFFICIENCY_RULES:END -->";

export const DEFAULT_AUTO_ACCEPT_THRESHOLD = 2;
export const DEFAULT_MAX_ACTIVE_RULES = 25;
export const DEFAULT_MAX_PROMPT_CHARS = 4000;
export const DEFAULT_DECAY_HALF_LIFE_DAYS = 30;
export const DEFAULT_RETIRE_CONFIDENCE_THRESHOLD = 0.25;
export const UTILITY_MODEL_EXEMPTION_NOTE =
  "Learned rules apply to agent turns and persona-specified requests; utility models (flash-lite, gemini-2.5-flash, gemini-3-flash, gemini-3.8-flash, gemini-flash-worker-agy) are exempt from system-prompt preamble injection by design (overseer replacement briefs still deliver learned rules directly in the brief).";

/**
 * Standing user preferences provably mined from this repository's git history,
 * tests, and guard/preamble invariants. Each item cites its exact provenance.
 */
export const SEEDED_USER_PREFERENCES = Object.freeze([
  {
    id: "pref-exact-hash-reporting",
    category: "user_preference",
    rule: "Always report exact SHA-256 hashes, commit SHAs, file paths, and command exit codes rather than approximations.",
    provenance: "patches/antigravity/systemPromptPreamble.js:110, core/update-guard.mjs:40 (sha256File)",
    pinned: true,
  },
  {
    id: "pref-never-touch-excluded-installs",
    category: "user_preference",
    rule: "Never patch, close, restart, or modify excluded installations (such as *-ref or protected installs) unless explicitly overridden.",
    provenance: "core/update-guard.mjs:584 (forceIncludeExcluded: false), patches/antigravity/index.mjs (filterAntigravityInstallations)",
    pinned: true,
  },
  {
    id: "pref-no-pr-without-approval",
    category: "user_preference",
    rule: "Never create a pull request without explicit approval from master; prepare pr-body.md locally instead.",
    provenance: "session standing policy & pr-body.md workflow",
    pinned: true,
  },
  {
    id: "pref-no-shared-patch-dir-writes",
    category: "user_preference",
    rule: "Never write to the shared antigravity-patch directory during isolated per-install operations; always use the per-install isolated patch directory.",
    provenance: "core/update-guard.mjs:546 (same_dir_refused), core/update-guard.mjs:597 (isolatedPatchDir)",
    pinned: true,
  },
  {
    id: "pref-preserve-stock-orig-baseline",
    category: "user_preference",
    rule: "Always preserve the stock app.asar.orig backup as the pristine restore baseline and verify ASAR integrity before and after patching.",
    provenance: "core/update-guard.mjs:114-169 (reseedOrigBackupIfStale), core/asar.mjs (verifyAsar)",
    pinned: true,
  },
  {
    id: "pref-verify-locally-before-claiming",
    category: "user_preference",
    rule: "Verify every change locally with real tests and exact outputs before claiming completion or pushing.",
    provenance: "patches/antigravity/systemPromptPreamble.js:134 (Verify locally before deploying)",
    pinned: true,
  },
  {
    id: "pref-skip-mcp-isolation",
    category: "user_preference",
    rule: "Thread --skip-mcp during patch apply and guard runs so mcp_config.json is never modified unexpectedly.",
    provenance: "bin/agentic-patches.mjs (--skip-mcp), core/update-guard.mjs (skipMcp: true)",
    pinned: true,
  },
  {
    id: "pref-tolerate-parallel-agent-files",
    category: "user_preference",
    rule: "Never overwrite, revert, or commit unstaged files owned by parallel agents (such as patches/antigravity/remoteSyncHub.js).",
    provenance: "core/update-guard.mjs:32 (DEFAULT_TOLERATED_DIRTY_FILES)",
    pinned: true,
  },
]);

function cleanLine(value, maxLen = 280) {
  const s = String(value == null ? "" : value)
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  // Keep plain ASCII punctuation for prompt compatibility.
  const ascii = s
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...");
  if (ascii.length <= maxLen) return ascii;
  return `${ascii.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function normalizeRuleKey(ruleText) {
  return cleanLine(ruleText, 400)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function makeRuleId(category, ruleText) {
  const hash = crypto.createHash("sha256").update(`${category}:${normalizeRuleKey(ruleText)}`).digest("hex").slice(0, 10);
  const catSlug = String(category || "rule")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
  return `rule-${catSlug || "gen"}-${hash}`;
}

export function getEfficiencyPaths(configDir = getConfigDir()) {
  const dir = path.resolve(configDir);
  return {
    configDir: dir,
    ledgerPath: path.join(dir, EFFICIENCY_LEDGER_FILENAME),
    statePath: path.join(dir, EFFICIENCY_STATE_FILENAME),
    promptPath: path.join(dir, LEARNED_RULES_FILENAME),
    snapshotsDir: path.join(dir, PROMPT_SNAPSHOTS_DIRNAME),
    logPath: path.join(dir, EFFICIENCY_LOG_FILENAME),
  };
}

export function appendEfficiencyLog(configDir, level, message, extra = null) {
  const paths = getEfficiencyPaths(configDir);
  const ts = new Date().toISOString();
  const suffix = extra && typeof extra === "object" ? ` ${JSON.stringify(extra)}` : "";
  const line = `[${ts}] [${String(level || "INFO").toUpperCase()}] ${message}${suffix}\n`;
  try {
    fs.mkdirSync(paths.configDir, { recursive: true });
    fs.appendFileSync(paths.logPath, line, "utf8");
  } catch {}
  return line;
}

export function readEfficiencyState(configDir = getConfigDir()) {
  const { statePath } = getEfficiencyPaths(configDir);
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return {
      rules: Array.isArray(raw?.rules) ? raw.rules : [],
      preferences: Array.isArray(raw?.preferences) ? raw.preferences : [],
      scorecards: raw?.scorecards && typeof raw.scorecards === "object" ? raw.scorecards : {},
      snapshots: Array.isArray(raw?.snapshots) ? raw.snapshots : [],
      lastPromptWriteBackAt: raw?.lastPromptWriteBackAt || null,
      lastAuditAt: raw?.lastAuditAt || null,
      lastTerminationAt: raw?.lastTerminationAt || null,
      lastSeedAt: raw?.lastSeedAt || null,
      ruleCap: Number.isFinite(Number(raw?.ruleCap)) ? Number(raw.ruleCap) : DEFAULT_MAX_ACTIVE_RULES,
    };
  } catch {
    return {
      rules: [],
      preferences: [],
      scorecards: {},
      snapshots: [],
      lastPromptWriteBackAt: null,
      lastAuditAt: null,
      lastTerminationAt: null,
      lastSeedAt: null,
      ruleCap: DEFAULT_MAX_ACTIVE_RULES,
    };
  }
}

export function writeEfficiencyState(configDir, state) {
  const { statePath } = getEfficiencyPaths(configDir);
  writeJsonAtomic(statePath, state, 0o600);
  return state;
}

export function formatEfficiencyEntry(entry) {
  const ts = cleanLine(entry?.timestamp || new Date().toISOString(), 40);
  const agentId = cleanLine(entry?.agentId || "unknown-agent", 96);
  const agentName = cleanLine(entry?.agentName || agentId, 80);
  const category = cleanLine(entry?.category || "inefficiency", 64);
  const planContext = cleanLine(entry?.planContext || "any", 32);
  const symptom = cleanLine(entry?.symptom || "Observed inefficiency.", 240);
  const evidence = cleanLine(entry?.evidence || "No concrete evidence recorded.", 300);
  const rootCause = cleanLine(entry?.rootCause || "Unrecorded root cause.", 240);
  const rule = cleanLine(entry?.rule || "Avoid repeating this inefficient behavior.", 240);
  const folded = entry?.foldedIntoPrompt ? "yes" : "no";

  return [
    `## ${ts} | ${category} | ${agentName} (${agentId})`,
    `- Timestamp: ${ts}`,
    `- Agent ID: ${agentId}`,
    `- Agent Name: ${agentName}`,
    `- Category: ${category}`,
    `- Plan context: ${planContext}`,
    `- Symptom: ${symptom}`,
    `- Evidence: ${evidence}`,
    `- Root cause: ${rootCause}`,
    `- Rule: ${rule}`,
    `- Folded into prompt: ${folded}`,
    "",
  ].join("\n");
}

export function parseEfficiencyLedger(markdownText) {
  const text = String(markdownText || "");
  if (!text.trim()) return [];
  const entriesIdx = text.indexOf("## Entries");
  const body = entriesIdx >= 0 ? text.slice(entriesIdx + "## Entries".length) : text;
  const sections = body.split(/\n(?=##\s+)/);
  const entries = [];

  for (const rawSection of sections) {
    const section = rawSection.trim();
    if (!section.startsWith("## ")) continue;
    const lines = section.split(/\r?\n/);
    const entry = {
      timestamp: "",
      agentId: "",
      agentName: "",
      category: "",
      planContext: "any",
      symptom: "",
      evidence: "",
      rootCause: "",
      rule: "",
      foldedIntoPrompt: false,
    };
    for (let i = 1; i < lines.length; i += 1) {
      const m = lines[i].match(/^-\s+([^:]+):\s*(.*)$/);
      if (!m) continue;
      const key = m[1].trim().toLowerCase();
      const val = m[2].trim();
      if (key === "timestamp") entry.timestamp = val;
      else if (key === "agent id") entry.agentId = val;
      else if (key === "agent name") entry.agentName = val;
      else if (key === "category") entry.category = val;
      else if (key === "plan context") entry.planContext = val || "any";
      else if (key === "symptom") entry.symptom = val;
      else if (key === "evidence") entry.evidence = val;
      else if (key === "root cause") entry.rootCause = val;
      else if (key === "rule") entry.rule = val;
      else if (key === "folded into prompt") entry.foldedIntoPrompt = /^yes|true|1$/i.test(val);
    }
    if (entry.category || entry.symptom || entry.rule) {
      entries.push(entry);
    }
  }
  return entries;
}

export function buildSummaryBlock(entries, nowIso = new Date().toISOString()) {
  const list = Array.isArray(entries) ? entries : [];
  const byCategory = new Map();
  const byRule = new Map();
  let foldedCount = 0;

  for (const e of list) {
    const cat = e.category || "unknown";
    byCategory.set(cat, (byCategory.get(cat) || 0) + 1);
    if (e.foldedIntoPrompt) foldedCount += 1;
    if (e.rule) {
      const key = normalizeRuleKey(e.rule);
      const prev = byRule.get(key) || { rule: e.rule, count: 0 };
      prev.count += 1;
      byRule.set(key, prev);
    }
  }

  const catLines =
    byCategory.size > 0
      ? [...byCategory.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([cat, count]) => `  - ${cat}: ${count}`)
      : ["  - (none yet)"];

  const topPatterns =
    byRule.size > 0
      ? [...byRule.values()]
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
          .map((item) => `  - (${item.count}x) ${item.rule}`)
      : ["  - (none yet)"];

  return [
    SUMMARY_START_MARKER,
    "## Summary",
    `- Last updated: ${nowIso}`,
    `- Total entries: ${list.length}`,
    `- Folded into system prompt: ${foldedCount}`,
    "- Counts by category:",
    ...catLines,
    "- Top recurring patterns:",
    ...topPatterns,
    SUMMARY_END_MARKER,
  ].join("\n");
}

function renderFullLedger(entries, existingEntriesBody, nowIso) {
  const summary = buildSummaryBlock(entries, nowIso);
  const body = String(existingEntriesBody || "").trim();
  return [
    "# EFFICIENCY.md - Agent Efficiency & Self-Improvement Ledger",
    "",
    summary,
    "",
    "## Entries",
    "",
    body ? `${body}\n` : "",
  ].join("\n");
}

export function appendEfficiencyEntry(configDir, entry, opts = {}) {
  const paths = getEfficiencyPaths(configDir);
  const nowIso = cleanLine(entry?.timestamp || new Date().toISOString(), 40);
  const formatted = formatEfficiencyEntry({ ...entry, timestamp: nowIso });

  if (opts.dryRun) {
    return { ok: true, dryRun: true, ledgerPath: paths.ledgerPath, appended: false, formatted };
  }

  fs.mkdirSync(paths.configDir, { recursive: true });
  let existingRaw = "";
  if (fs.existsSync(paths.ledgerPath)) {
    existingRaw = fs.readFileSync(paths.ledgerPath, "utf8");
  }

  const existingEntries = parseEfficiencyLedger(existingRaw);
  const entriesMarkerIdx = existingRaw.indexOf("## Entries");
  const existingBody =
    entriesMarkerIdx >= 0 ? existingRaw.slice(entriesMarkerIdx + "## Entries".length).trim() : "";

  const nextBody = existingBody ? `${existingBody}\n\n${formatted.trim()}` : formatted.trim();
  const nextEntries = [...existingEntries, ...parseEfficiencyLedger(`## Entries\n\n${formatted}`)];
  const fullContent = renderFullLedger(nextEntries, nextBody, nowIso);

  const tmpPath = `${paths.ledgerPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, fullContent, "utf8");
    fs.renameSync(tmpPath, paths.ledgerPath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }

  return {
    ok: true,
    ledgerPath: paths.ledgerPath,
    appended: true,
    totalEntries: nextEntries.length,
  };
}

export function readEfficiencyLedger(configDir = getConfigDir()) {
  const { ledgerPath } = getEfficiencyPaths(configDir);
  try {
    if (!fs.existsSync(ledgerPath)) return [];
    return parseEfficiencyLedger(fs.readFileSync(ledgerPath, "utf8"));
  } catch {
    return [];
  }
}

/**
 * Propose a rule from a detected inefficiency or ledger entry.
 * Deduplicates against existing rules and auto-accepts when recurrence >= threshold or highConfidence.
 */
export function proposeRuleFromEntry(configDir, input, opts = {}) {
  const state = readEfficiencyState(configDir);
  const category = cleanLine(input?.category || "inefficiency", 64);
  const ruleText = cleanLine(input?.rule || "", 240);
  if (!ruleText) {
    throw new Error("Rule text is required");
  }
  const threshold = Number.isFinite(Number(opts.autoAcceptThreshold))
    ? Math.max(1, Math.floor(Number(opts.autoAcceptThreshold)))
    : DEFAULT_AUTO_ACCEPT_THRESHOLD;
  const nowIso = new Date(Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now()).toISOString();
  const normKey = normalizeRuleKey(ruleText);

  let existing = state.rules.find((r) => normalizeRuleKey(r.rule) === normKey);
  let deduped = false;

  if (existing) {
    deduped = true;
    existing.occurrences = (Number(existing.occurrences) || 1) + 1;
    existing.lastTriggeredAt = nowIso;
    existing.confidence = Math.min(1, Number((Number(existing.confidence || 0.6) + 0.15).toFixed(3)));
    if (input?.evidence) {
      existing.evidenceSamples = [...new Set([...(existing.evidenceSamples || []), cleanLine(input.evidence, 180)])].slice(-5);
    }
    if (existing.status === "proposed" && (existing.occurrences >= threshold || input?.highConfidence)) {
      existing.status = "accepted";
      existing.acceptedAt = nowIso;
    }
  } else {
    const id = cleanLine(input?.id || makeRuleId(category, ruleText), 64);
    const shouldAccept = Boolean(input?.highConfidence || input?.pinned || threshold <= 1);
    const planContext = cleanLine(input?.planContext || "any", 32) || "any";
    const planScoped = Boolean(input?.planScoped || (planContext !== "any" && input?.planScoped !== false && category === "plan_budget_overrun"));
    const applicablePlans = Array.isArray(input?.applicablePlans)
      ? input.applicablePlans.map((p) => cleanLine(p, 32)).filter(Boolean)
      : planScoped && planContext !== "any"
        ? [planContext]
        : [];
    const coversCategories = Array.isArray(input?.coversCategories)
      ? input.coversCategories.map((c) => cleanLine(c, 64)).filter(Boolean)
      : [];
    const coversPatterns = Array.isArray(input?.coversPatterns)
      ? input.coversPatterns.map((p) => cleanLine(p, 200)).filter(Boolean)
      : [];
    const allowRereadPaths = Array.isArray(input?.allowRereadPaths)
      ? input.allowRereadPaths.map((p) => cleanLine(p, 260)).filter(Boolean)
      : [];
    const coversFingerprint = cleanLine(input?.coversFingerprint || "", 64) || null;
    existing = {
      id,
      category,
      rule: ruleText,
      planContext,
      planScoped,
      applicablePlans,
      ...(coversCategories.length > 0 ? { coversCategories } : {}),
      ...(coversPatterns.length > 0 ? { coversPatterns } : {}),
      ...(allowRereadPaths.length > 0 ? { allowRereadPaths } : {}),
      ...(coversFingerprint ? { coversFingerprint } : {}),
      status: shouldAccept ? "accepted" : "proposed",
      occurrences: 1,
      confidence: input?.highConfidence || input?.pinned ? 0.95 : 0.65,
      pinned: Boolean(input?.pinned),
      provenance: cleanLine(input?.provenance || "", 200),
      evidenceSamples: input?.evidence ? [cleanLine(input.evidence, 180)] : [],
      createdAt: nowIso,
      lastTriggeredAt: nowIso,
      acceptedAt: shouldAccept ? nowIso : null,
      rejectedReason: null,
      disabledReason: null,
    };
    state.rules.push(existing);
  }

  if (!opts.dryRun) {
    writeEfficiencyState(configDir, state);
  }

  return { ok: true, deduped, dryRun: Boolean(opts.dryRun), rule: existing };
}

export function rejectRule(configDir, ruleId, reason = "", opts = {}) {
  const state = readEfficiencyState(configDir);
  const rule = state.rules.find((r) => r.id === ruleId);
  if (!rule) return { ok: false, error: `Rule not found: ${ruleId}` };
  rule.status = "rejected";
  rule.rejectedReason = cleanLine(reason || "Rejected by operator", 200);
  rule.updatedAt = new Date().toISOString();
  if (!opts.dryRun) writeEfficiencyState(configDir, state);
  return { ok: true, dryRun: Boolean(opts.dryRun), rule };
}

export function disableRule(configDir, ruleId, reason = "", opts = {}) {
  const state = readEfficiencyState(configDir);
  const rule = state.rules.find((r) => r.id === ruleId);
  if (!rule) return { ok: false, error: `Rule not found: ${ruleId}` };
  rule.status = "disabled";
  rule.disabledReason = cleanLine(reason || "Disabled by operator", 200);
  rule.updatedAt = new Date().toISOString();
  if (!opts.dryRun) writeEfficiencyState(configDir, state);
  return { ok: true, dryRun: Boolean(opts.dryRun), rule };
}

/**
 * Apply exponential confidence decay to unpinned accepted rules.
 * Rules that decay below retireThreshold are automatically retired.
 */
export function applyConfidenceDecay(configDir, opts = {}) {
  const state = readEfficiencyState(configDir);
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const halfLifeDays = Number.isFinite(Number(opts.halfLifeDays))
    ? Math.max(1, Number(opts.halfLifeDays))
    : DEFAULT_DECAY_HALF_LIFE_DAYS;
  const retireThreshold = Number.isFinite(Number(opts.retireThreshold))
    ? Number(opts.retireThreshold)
    : DEFAULT_RETIRE_CONFIDENCE_THRESHOLD;

  const retiredIds = [];
  const updated = [];

  for (const rule of state.rules) {
    if (rule.status !== "accepted" || rule.pinned) continue;
    const lastMs = Date.parse(rule.lastTriggeredAt || rule.acceptedAt || rule.createdAt || "") || nowMs;
    const ageDays = Math.max(0, (nowMs - lastMs) / (24 * 60 * 60 * 1000));
    const baseConf = Number.isFinite(Number(rule.confidence)) ? Number(rule.confidence) : 0.7;
    const decayed = Number((baseConf * Math.pow(0.5, ageDays / halfLifeDays)).toFixed(4));
    rule.effectiveConfidence = decayed;
    if (decayed < retireThreshold) {
      rule.status = "retired";
      rule.retiredAt = new Date(nowMs).toISOString();
      rule.retiredReason = `confidence_decay (${decayed} < ${retireThreshold})`;
      retiredIds.push(rule.id);
    }
    updated.push({ id: rule.id, effectiveConfidence: decayed, status: rule.status });
  }

  if (!opts.dryRun) {
    writeEfficiencyState(configDir, state);
  }
  return { ok: true, dryRun: Boolean(opts.dryRun), retiredIds, updated };
}

export function ruleAppliesToPlan(rule, currentPlan) {
  if (!rule) return false;
  if (rule.pinned) return true;
  if (!currentPlan || currentPlan === "any") return true;
  const normCurrent = String(currentPlan).trim().toLowerCase();
  const applicable = Array.isArray(rule.applicablePlans) ? rule.applicablePlans.map((p) => String(p).trim().toLowerCase()).filter(Boolean) : [];
  if (applicable.length > 0) {
    return applicable.includes("any") || applicable.includes(normCurrent);
  }
  const ctx = String(rule.planContext || "any").trim().toLowerCase();
  if (rule.planScoped && ctx && ctx !== "any") {
    return ctx === normCurrent;
  }
  return true;
}

export function buildManagedLearnedRulesBlock(rules, opts = {}) {
  const maxRules = Number.isFinite(Number(opts.maxRules))
    ? Math.max(1, Math.floor(Number(opts.maxRules)))
    : DEFAULT_MAX_ACTIVE_RULES;
  const maxChars = Number.isFinite(Number(opts.maxChars))
    ? Math.max(400, Math.floor(Number(opts.maxChars)))
    : DEFAULT_MAX_PROMPT_CHARS;
  const currentPlan = opts.currentPlan ? String(opts.currentPlan).trim() : "";
  const budgetDegradationLevel = opts.budgetDegradationLevel ? String(opts.budgetDegradationLevel).trim() : "";

  const accepted = (Array.isArray(rules) ? rules : []).filter(
    (r) => r && r.status === "accepted" && r.rule && ruleAppliesToPlan(r, currentPlan)
  );
  // Rank: pinned first, then highest effectiveConfidence/confidence, then highest occurrences, then most recently triggered.
  const ranked = [...accepted].sort((a, b) => {
    if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
    const confA = Number(a.effectiveConfidence ?? a.confidence ?? 0.5);
    const confB = Number(b.effectiveConfidence ?? b.confidence ?? 0.5);
    if (confB !== confA) return confB - confA;
    const occDiff = (Number(b.occurrences) || 0) - (Number(a.occurrences) || 0);
    if (occDiff !== 0) return occDiff;
    return String(b.lastTriggeredAt || "").localeCompare(String(a.lastTriggeredAt || ""));
  });

  const selected = [];
  const pruned = [];
  const headerLines = [
    LEARNED_RULES_START_MARKER,
    "### Learned efficiency and user-preference rules",
  ];
  const budgetRuleLine =
    budgetDegradationLevel && ["tightening", "conserving", "at_ceiling"].includes(budgetDegradationLevel)
      ? `- Budget headroom is ${budgetDegradationLevel}: minimize redundant tool calls, batch reads, and keep intermediate outputs concise while preserving full answer quality.`
      : "";
  const footerLine = LEARNED_RULES_END_MARKER;
  let charCount = headerLines.join("\n").length + footerLine.length + (budgetRuleLine ? budgetRuleLine.length + 2 : 0) + 4;

  for (const r of ranked) {
    const bullet = `- ${cleanLine(r.rule, 240)}`;
    if (selected.length >= maxRules || charCount + bullet.length + 1 > maxChars) {
      pruned.push(r);
      continue;
    }
    selected.push(r);
    charCount += bullet.length + 1;
  }

  const bodyBullets = [
    ...(budgetRuleLine ? [budgetRuleLine] : []),
    ...selected.map((r) => `- ${cleanLine(r.rule, 240)}`),
  ];

  const text =
    bodyBullets.length > 0
      ? [...headerLines, ...bodyBullets, footerLine].join("\n")
      : [LEARNED_RULES_START_MARKER, "### Learned efficiency and user-preference rules", "- (no active rules)", LEARNED_RULES_END_MARKER].join("\n");

  return {
    text,
    selected,
    pruned,
    maxRules,
    maxChars,
    currentPlan: currentPlan || null,
    budgetRuleInjected: Boolean(budgetRuleLine),
  };
}

/**
 * Compute a rolling per-user efficiency baseline from historical agent scorecards.
 */
export function computeEfficiencyBaseline(scorecards) {
  const list = Array.isArray(scorecards)
    ? scorecards
    : scorecards && typeof scorecards === "object"
      ? Object.values(scorecards)
      : [];
  const valid = list.filter((s) => s && typeof s === "object" && Number.isFinite(Number(s.score)));
  if (valid.length === 0) {
    return {
      sampleCount: 0,
      avgScore: 100,
      avgTokensPerDeliverable: 0,
      avgWasteRatio: 0,
    };
  }
  let scoreSum = 0;
  let tpdSum = 0;
  let tpdCount = 0;
  let wasteSum = 0;
  for (const s of valid) {
    scoreSum += Number(s.score) || 0;
    wasteSum += Number(s.wasteRatio) || 0;
    const deliv = Number(s.deliverablesCount) || 0;
    const tokens = Number(s.totalTokens) || 0;
    if (deliv > 0 && tokens > 0) {
      tpdSum += tokens / deliv;
      tpdCount += 1;
    }
  }
  return {
    sampleCount: valid.length,
    avgScore: Number((scoreSum / valid.length).toFixed(2)),
    avgTokensPerDeliverable: tpdCount > 0 ? Math.round(tpdSum / tpdCount) : 0,
    avgWasteRatio: Number((wasteSum / valid.length).toFixed(4)),
  };
}

export function compareAgainstBaseline(scorecard, baseline) {
  const base = baseline || computeEfficiencyBaseline([]);
  const score = Number(scorecard?.score) || 0;
  const wasteRatio = Number(scorecard?.wasteRatio) || 0;
  const deliv = Number(scorecard?.deliverablesCount) || 0;
  const tokens = Number(scorecard?.totalTokens) || 0;
  const tpd = deliv > 0 ? Math.round(tokens / deliv) : tokens;

  const scoreDelta = Number((score - base.avgScore).toFixed(2));
  const wasteRatioDelta = Number((wasteRatio - base.avgWasteRatio).toFixed(4));
  const tokensPerDeliverableDelta =
    base.avgTokensPerDeliverable > 0 ? tpd - base.avgTokensPerDeliverable : 0;
  const improved = scoreDelta >= 0 && wasteRatioDelta <= 0 && tokensPerDeliverableDelta <= 0;

  return {
    improved,
    scoreDelta,
    wasteRatioDelta,
    tokensPerDeliverableDelta,
    baselineSampleCount: base.sampleCount,
  };
}

/**
 * Regenerate learned-rules-prompt.md wholesale (idempotent, delimited by explicit markers),
 * saving a timestamped snapshot of the previous file before overwriting so rollback is always possible.
 */
export function applyAcceptedRulesToPrompt(configDir, opts = {}) {
  const paths = getEfficiencyPaths(configDir);
  const state = readEfficiencyState(configDir);
  const maxRules = Number.isFinite(Number(opts.maxRules))
    ? Math.max(1, Math.floor(Number(opts.maxRules)))
    : state.ruleCap || DEFAULT_MAX_ACTIVE_RULES;
  const maxChars = Number.isFinite(Number(opts.maxChars))
    ? Math.max(400, Math.floor(Number(opts.maxChars)))
    : DEFAULT_MAX_PROMPT_CHARS;

  const built = buildManagedLearnedRulesBlock(state.rules, {
    maxRules,
    maxChars,
    currentPlan: opts.currentPlan,
    budgetDegradationLevel: opts.budgetDegradationLevel,
  });
  const nowIso = new Date().toISOString();

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      promptPath: paths.promptPath,
      appliedCount: built.selected.length,
      prunedIds: built.pruned.map((r) => r.id),
      ruleCap: maxRules,
      text: built.text,
    };
  }

  fs.mkdirSync(paths.configDir, { recursive: true });
  fs.mkdirSync(paths.snapshotsDir, { recursive: true });

  let snapshotPath = null;
  if (fs.existsSync(paths.promptPath)) {
    const prevText = fs.readFileSync(paths.promptPath, "utf8");
    const stamp = nowIso.replace(/[:.]/g, "-");
    snapshotPath = path.join(paths.snapshotsDir, `learned-rules-${stamp}-${Math.random().toString(36).slice(2, 6)}.md`);
    fs.writeFileSync(snapshotPath, prevText, "utf8");
    state.snapshots = [...(state.snapshots || []), { path: snapshotPath, createdAt: nowIso }].slice(-20);
  }

  const tmpPath = `${paths.promptPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, `${built.text}\n`, "utf8");
    fs.renameSync(tmpPath, paths.promptPath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }

  // Mark pruned rules so status accurately reflects budget pruning
  const prunedSet = new Set(built.pruned.map((r) => r.id));
  for (const r of state.rules) {
    if (prunedSet.has(r.id)) {
      r.prunedByBudget = true;
    } else if (r.status === "accepted") {
      r.prunedByBudget = false;
      r.foldedIntoPrompt = true;
    }
  }

  state.ruleCap = maxRules;
  state.lastPromptWriteBackAt = nowIso;
  writeEfficiencyState(configDir, state);

  return {
    ok: true,
    dryRun: false,
    promptPath: paths.promptPath,
    snapshotPath,
    appliedCount: built.selected.length,
    prunedIds: [...prunedSet],
    ruleCap: maxRules,
  };
}

export function rollbackPromptBlock(configDir, opts = {}) {
  const paths = getEfficiencyPaths(configDir);
  const state = readEfficiencyState(configDir);
  const snapshots = Array.isArray(state.snapshots) ? state.snapshots : [];
  let targetSnap = opts.snapshotPath || null;

  if (!targetSnap) {
    for (let i = snapshots.length - 1; i >= 0; i -= 1) {
      if (snapshots[i]?.path && fs.existsSync(snapshots[i].path)) {
        targetSnap = snapshots[i].path;
        break;
      }
    }
  }
  if (!targetSnap || !fs.existsSync(targetSnap)) {
    return { ok: false, error: "No prompt snapshot available for rollback" };
  }

  const restoredText = fs.readFileSync(targetSnap, "utf8");
  if (opts.dryRun) {
    return { ok: true, dryRun: true, restoredFrom: targetSnap, promptPath: paths.promptPath };
  }

  fs.mkdirSync(paths.configDir, { recursive: true });
  fs.writeFileSync(paths.promptPath, restoredText, "utf8");
  state.lastPromptWriteBackAt = new Date().toISOString();
  state.lastRollbackFrom = targetSnap;
  writeEfficiencyState(configDir, state);

  return { ok: true, dryRun: false, restoredFrom: targetSnap, promptPath: paths.promptPath };
}

/**
 * Seed master's provable standing preferences from repo history & tests (idempotent).
 */
export function seedDefaultUserPreferences(configDir, opts = {}) {
  const state = readEfficiencyState(configDir);
  let seededCount = 0;
  const nowIso = new Date().toISOString();

  for (const pref of SEEDED_USER_PREFERENCES) {
    const existsPref = state.preferences.some((p) => p.id === pref.id);
    if (!existsPref) {
      state.preferences.push({
        id: pref.id,
        source: "repo_seed",
        rawCorrection: pref.rule,
        distilledPreference: pref.rule,
        provenance: pref.provenance,
        occurrences: 2,
        promoted: true,
        pinned: true,
        createdAt: nowIso,
      });
      seededCount += 1;
    }
    const existsRule = state.rules.some((r) => r.id === pref.id || normalizeRuleKey(r.rule) === normalizeRuleKey(pref.rule));
    if (!existsRule) {
      state.rules.push({
        id: pref.id,
        category: "user_preference",
        rule: pref.rule,
        status: "accepted",
        occurrences: 2,
        confidence: 1.0,
        pinned: true,
        provenance: pref.provenance,
        evidenceSamples: [pref.provenance],
        createdAt: nowIso,
        lastTriggeredAt: nowIso,
        acceptedAt: nowIso,
        foldedIntoPrompt: false,
      });
    }
  }

  state.lastSeedAt = nowIso;
  if (!opts.dryRun) {
    writeEfficiencyState(configDir, state);
  }
  return {
    ok: true,
    dryRun: Boolean(opts.dryRun),
    seededCount,
    totalSeededCatalog: SEEDED_USER_PREFERENCES.length,
  };
}

/**
 * Capture a user correction / standing preference and promote repeated preferences into accepted rules.
 */
export function recordUserCorrection(configDir, correction, opts = {}) {
  const state = readEfficiencyState(configDir);
  const rawCorrection = cleanLine(correction?.rawCorrection || "", 320);
  const distilledPreference = cleanLine(correction?.distilledPreference || rawCorrection, 240);
  const source = cleanLine(correction?.source || "user", 120);
  if (!distilledPreference) {
    throw new Error("distilledPreference or rawCorrection is required");
  }
  const promoteThreshold = Number.isFinite(Number(opts.promoteThreshold))
    ? Math.max(1, Math.floor(Number(opts.promoteThreshold)))
    : 2;
  const nowIso = new Date().toISOString();
  const key = normalizeRuleKey(distilledPreference);

  let pref = state.preferences.find((p) => normalizeRuleKey(p.distilledPreference) === key);
  if (pref) {
    pref.occurrences = (Number(pref.occurrences) || 1) + 1;
    pref.lastSeenAt = nowIso;
    pref.sources = [...new Set([...(pref.sources || [pref.source]), source])].slice(-10);
  } else {
    pref = {
      id: `pref-${crypto.createHash("sha256").update(key).digest("hex").slice(0, 10)}`,
      source,
      sources: [source],
      rawCorrection,
      distilledPreference,
      occurrences: 1,
      promoted: false,
      createdAt: nowIso,
      lastSeenAt: nowIso,
    };
    state.preferences.push(pref);
  }

  let ruleId = pref.ruleId || null;
  if (!pref.promoted && (pref.occurrences >= promoteThreshold || opts.immediatePromote)) {
    pref.promoted = true;
    const rule = {
      id: pref.id,
      category: "user_preference",
      rule: distilledPreference,
      status: "accepted",
      occurrences: pref.occurrences,
      confidence: 0.95,
      pinned: true,
      provenance: `user_correction:${source}`,
      evidenceSamples: [rawCorrection],
      createdAt: nowIso,
      lastTriggeredAt: nowIso,
      acceptedAt: nowIso,
      foldedIntoPrompt: false,
    };
    const existingIdx = state.rules.findIndex((r) => normalizeRuleKey(r.rule) === key);
    if (existingIdx >= 0) {
      state.rules[existingIdx] = { ...state.rules[existingIdx], ...rule };
      ruleId = state.rules[existingIdx].id;
    } else {
      state.rules.push(rule);
      ruleId = rule.id;
    }
    pref.ruleId = ruleId;
  }

  if (!opts.dryRun) {
    writeEfficiencyState(configDir, state);
  }

  return {
    ok: true,
    dryRun: Boolean(opts.dryRun),
    preference: pref,
    promoted: Boolean(pref.promoted),
    ruleId,
  };
}

export function getEfficiencyStatus(opts = {}) {
  const configDir = opts.configDir || getConfigDir();
  const paths = getEfficiencyPaths(configDir);
  const state = readEfficiencyState(configDir);
  const ledgerEntries = readEfficiencyLedger(configDir);

  const countsByCategory = {};
  for (const e of ledgerEntries) {
    const cat = e.category || "unknown";
    countsByCategory[cat] = (countsByCategory[cat] || 0) + 1;
  }

  const activeRules = state.rules.filter((r) => r.status === "accepted" && !r.prunedByBudget);
  const proposedRules = state.rules.filter((r) => r.status === "proposed");
  const rejectedRules = state.rules.filter((r) => r.status === "rejected");
  const disabledRules = state.rules.filter((r) => r.status === "disabled");
  const retiredRules = state.rules.filter((r) => r.status === "retired");
  const scorecards = state.scorecards && typeof state.scorecards === "object" ? state.scorecards : {};

  return {
    paths,
    ruleCap: state.ruleCap || DEFAULT_MAX_ACTIVE_RULES,
    activeRulesCount: activeRules.length,
    proposedRulesCount: proposedRules.length,
    rejectedRulesCount: rejectedRules.length,
    disabledRulesCount: disabledRules.length,
    retiredRulesCount: retiredRules.length,
    rulesInEffect: activeRules.map((r) => ({
      id: r.id,
      category: r.category,
      rule: r.rule,
      occurrences: r.occurrences,
      confidence: r.effectiveConfidence ?? r.confidence,
      pinned: Boolean(r.pinned),
    })),
    ledgerEntryCount: ledgerEntries.length,
    countsByCategory,
    preferencesCount: state.preferences.length,
    agentsTracked: Object.keys(scorecards).length,
    scorecards,
    snapshotCount: state.snapshots.length,
    promptBlockExists: fs.existsSync(paths.promptPath),
    scopeNote: UTILITY_MODEL_EXEMPTION_NOTE,
    lastAuditAt: state.lastAuditAt || null,
    lastTerminationAt: state.lastTerminationAt || null,
    lastPromptWriteBackAt: state.lastPromptWriteBackAt || null,
  };
}
