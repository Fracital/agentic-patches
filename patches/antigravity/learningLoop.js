"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const AUTO_LESSONS_START_MARKER = "<!-- AGENTIC_AUTO_LESSONS:START -->";
const AUTO_LESSONS_END_MARKER = "<!-- AGENTIC_AUTO_LESSONS:END -->";
const MAX_LESSONS = 40;
const MAX_MESSAGE_LEN = 220;
const MAX_PREAMBLE_LESSONS = 6;
const MAX_PREAMBLE_CHARS = 1200;
const INEFFECTIVE_AFTER_INJECT_THRESHOLD = 3;

function resolveConfigDir(opts = {}) {
  if (typeof opts?.configDir === "string" && opts.configDir.trim()) {
    return path.resolve(opts.configDir.trim());
  }
  if (process.env.AGENTIC_PATCHES_CONFIG_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR);
  }
  const platform = opts?.platform || process.platform;
  const home = opts?.homeDir || process.env.USERPROFILE || process.env.HOME || os.homedir();
  if (platform === "win32") {
    const appData = opts?.appData || process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "agentic-patches");
  }
  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(xdg, "agentic-patches");
}

function resolveLessonsStorePath(opts = {}) {
  if (typeof opts?.storePath === "string" && opts.storePath.trim()) {
    return path.resolve(opts.storePath.trim());
  }
  return path.join(resolveConfigDir(opts), "learning", "lessons.json");
}

function sanitizeLessonText(raw, maxLen = MAX_MESSAGE_LEN) {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // Redact tokens, keys, emails, cookies, and query secrets before persisting.
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  s = s.replace(/\bya29\.[A-Za-z0-9._-]+/g, "[REDACTED_TOKEN]");
  s = s.replace(/\bAIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]");
  s = s.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[REDACTED_KEY]");
  s = s.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED_JWT]");
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
  s = s.replace(/\b(cookie|set-cookie|authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|secret)\s*[:=]\s*[^;\s]+/gi, "$1=[REDACTED]");
  if (s.length > maxLen) s = `${s.slice(0, maxLen - 3)}...`;
  return s;
}

function computeLessonHash(input = {}) {
  const signal = String(input.signal || "runtime_error").trim().toLowerCase();
  const toolName = String(input.toolName || "").trim().toLowerCase();
  const errorClass = String(input.errorClass || "").trim().toLowerCase();
  const message = sanitizeLessonText(input.message || "", 120).toLowerCase();
  return crypto.createHash("sha256").update(`${signal}|${toolName}|${errorClass}|${message}`).digest("hex").slice(0, 16);
}

function generalizeFailureSignal(input = {}) {
  const signal = String(input.signal || "runtime_error").trim().toLowerCase();
  const toolName = sanitizeLessonText(input.toolName || "", 60);
  const errorClass = sanitizeLessonText(input.errorClass || "Error", 60);
  const message = sanitizeLessonText(input.message || "", MAX_MESSAGE_LEN);
  const filePath = sanitizeLessonText(input.filePath || "", 120);

  if (signal === "ask_user_sse_resume_error") {
    return {
      title: `Avoid premature stream end in ${toolName || "ask_user_question"}`,
      trigger: `SSE resume fails with ${errorClass}${message ? `: ${message}` : ""}`,
      prevention: "Wait for async response stream completion before closing the response handle.",
      generalized: true,
    };
  }
  if (signal === "ask_user_abandoned") {
    return {
      title: "Keep clarification questions concise and actionable",
      trigger: `Clarification prompt was abandoned or skipped (${errorClass})`,
      prevention: "Ask fewer, clearer questions with explicit options and avoid re-asking answered prompts.",
      generalized: true,
    };
  }
  if (signal === "quota_exhausted_429") {
    return {
      title: "Respect model quota exhaustion and fall back cleanly",
      trigger: `Quota exhausted (429)${message ? `: ${message}` : ""}`,
      prevention: "Do not retry the exhausted model in a tight loop; switch to an available fallback or pause until reset.",
      generalized: true,
    };
  }
  if (signal === "service_unavailable_503" || signal === "proxy_cooldown") {
    return {
      title: "Back off on transient upstream unavailability",
      trigger: `${signal}${message ? `: ${message}` : ""}`,
      prevention: "Avoid immediate duplicate retries during cooldown windows.",
      generalized: true,
    };
  }
  if (signal === "defender_risk_pattern") {
    return {
      title: "Keep runtime process launches Defender-clean",
      trigger: `Defender-risk pattern detected${message ? `: ${message}` : ""}`,
      prevention: "Use plain, unencoded arguments with no hidden windows, no scheduled tasks, and never modify Defender configuration.",
      generalized: true,
    };
  }
  return {
    title: `Prevent recurring ${errorClass} in ${toolName || "runtime"}`,
    trigger: `${toolName || "runtime"} raised ${errorClass}${message ? `: ${message}` : ""}${filePath ? ` (${filePath})` : ""}`,
    prevention: `Validate inputs and handle ${errorClass} explicitly before repeating the failing action.`,
    generalized: false,
  };
}

function createEmptyStore() {
  return {
    version: 1,
    updatedAt: null,
    lessons: [],
  };
}

function loadLessonsStore(opts = {}) {
  const storePath = resolveLessonsStorePath(opts);
  try {
    if (!fs.existsSync(storePath)) return createEmptyStore();
    const raw = fs.readFileSync(storePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.lessons)) {
      return createEmptyStore();
    }
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      lessons: parsed.lessons.filter((l) => l && typeof l === "object" && typeof l.hash === "string"),
    };
  } catch {
    return createEmptyStore();
  }
}

function writeLessonsStoreAtomic(store, opts = {}) {
  const storePath = resolveLessonsStorePath(opts);
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.lessons.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmp, storePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // Ignore cleanup errors.
    }
  }
}

function computeLessonEffectiveness(lesson) {
  if (!lesson || typeof lesson !== "object") {
    return { status: "unseen", score: 0, occurrencesBeforeInject: 0, occurrencesAfterInject: 0 };
  }
  const injected = Number(lesson.injectedCount || 0);
  const before = Number(lesson.occurrencesBeforeInject || 0);
  const after = Number(lesson.occurrencesAfterInject || 0);
  if (injected <= 0) {
    return { status: "unseen", score: 0, occurrencesBeforeInject: before, occurrencesAfterInject: after };
  }
  if (after === 0) {
    return { status: "effective", score: 2, occurrencesBeforeInject: before, occurrencesAfterInject: after };
  }
  if (after >= INEFFECTIVE_AFTER_INJECT_THRESHOLD) {
    return { status: "ineffective", score: -1, occurrencesBeforeInject: before, occurrencesAfterInject: after };
  }
  return { status: "improving", score: 1, occurrencesBeforeInject: before, occurrencesAfterInject: after };
}

function pruneLessons(lessons, cap = MAX_LESSONS) {
  if (lessons.length <= cap) return lessons;
  const sorted = [...lessons].sort((a, b) => {
    const ea = computeLessonEffectiveness(a).score;
    const eb = computeLessonEffectiveness(b).score;
    if (ea !== eb) return eb - ea;
    const oa = Number(a.occurrences || 0);
    const ob = Number(b.occurrences || 0);
    if (oa !== ob) return ob - oa;
    return String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || ""));
  });
  return sorted.slice(0, cap);
}

function recordFailureLesson(input = {}, opts = {}) {
  try {
    const nowIso = new Date().toISOString();
    const signal = sanitizeLessonText(input.signal || "runtime_error", 60) || "runtime_error";
    const toolName = sanitizeLessonText(input.toolName || "", 60);
    const errorClass = sanitizeLessonText(input.errorClass || "Error", 60) || "Error";
    const message = sanitizeLessonText(input.message || "", MAX_MESSAGE_LEN);
    const filePath = sanitizeLessonText(input.filePath || "", 120);
    const hash = computeLessonHash({ signal, toolName, errorClass, message });
    const rule = generalizeFailureSignal({ signal, toolName, errorClass, message, filePath });

    const store = loadLessonsStore(opts);
    const existing = store.lessons.find((l) => l.hash === hash);
    if (existing) {
      existing.occurrences = Number(existing.occurrences || 0) + 1;
      existing.lastSeenAt = nowIso;
      if (Number(existing.injectedCount || 0) > 0) {
        existing.occurrencesAfterInject = Number(existing.occurrencesAfterInject || 0) + 1;
      } else {
        existing.occurrencesBeforeInject = Number(existing.occurrencesBeforeInject || 0) + 1;
      }
      existing.effectiveness = computeLessonEffectiveness(existing).status;
    } else {
      const entry = {
        hash,
        signal,
        toolName,
        errorClass,
        message,
        filePath,
        title: rule.title,
        trigger: rule.trigger,
        prevention: rule.prevention,
        generalized: rule.generalized,
        occurrences: 1,
        injectedCount: 0,
        occurrencesBeforeInject: 1,
        occurrencesAfterInject: 0,
        effectiveness: "unseen",
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        lastInjectedAt: null,
      };
      store.lessons.push(entry);
    }

    store.lessons = pruneLessons(store.lessons, Number(opts.maxLessons) > 0 ? Number(opts.maxLessons) : MAX_LESSONS);
    store.updatedAt = nowIso;
    writeLessonsStoreAtomic(store, opts);
    return { ok: true, hash, storePath: resolveLessonsStorePath(opts) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function markLessonsInjected(hashes = [], opts = {}) {
  try {
    const wanted = new Set(Array.isArray(hashes) ? hashes.map((h) => String(h || "").trim()).filter(Boolean) : []);
    if (wanted.size === 0) return { ok: true, updated: 0 };
    const nowIso = new Date().toISOString();
    const store = loadLessonsStore(opts);
    let updated = 0;
    for (const lesson of store.lessons) {
      if (!wanted.has(lesson.hash)) continue;
      lesson.injectedCount = Number(lesson.injectedCount || 0) + 1;
      lesson.lastInjectedAt = nowIso;
      lesson.effectiveness = computeLessonEffectiveness(lesson).status;
      updated += 1;
    }
    if (updated > 0) {
      store.updatedAt = nowIso;
      writeLessonsStoreAtomic(store, opts);
    }
    return { ok: true, updated };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function selectActiveLessonsForPreamble(opts = {}) {
  const store = loadLessonsStore(opts);
  const eligible = store.lessons.filter((l) => computeLessonEffectiveness(l).status !== "ineffective");
  eligible.sort((a, b) => {
    const oa = Number(a.occurrences || 0);
    const ob = Number(b.occurrences || 0);
    if (oa !== ob) return ob - oa;
    return String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || ""));
  });
  const limit = Number(opts.maxLessons) > 0 ? Number(opts.maxLessons) : MAX_PREAMBLE_LESSONS;
  return eligible.slice(0, limit);
}

function formatLessonsForPreamble(opts = {}) {
  const selected = selectActiveLessonsForPreamble(opts);
  if (selected.length === 0) return "";
  const lines = [
    AUTO_LESSONS_START_MARKER,
    "### Automatic runtime lessons",
  ];
  for (const l of selected) {
    const toolLabel = l.toolName ? ` (${l.toolName})` : "";
    const line = `- ${l.title}${toolLabel}: ${l.prevention}`;
    if (lines.join("\n").length + line.length + AUTO_LESSONS_END_MARKER.length + 2 > MAX_PREAMBLE_CHARS) {
      break;
    }
    lines.push(line);
  }
  if (lines.length <= 2) return "";
  lines.push(AUTO_LESSONS_END_MARKER);
  return lines.join("\n");
}

function upsertAutoLessonsBlock(systemText, blockText) {
  const existing = typeof systemText === "string" ? systemText : "";
  const block = typeof blockText === "string" ? blockText.trim() : "";
  const startIdx = existing.indexOf(AUTO_LESSONS_START_MARKER);
  const endIdx = existing.indexOf(AUTO_LESSONS_END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).trimEnd();
    const after = existing.slice(endIdx + AUTO_LESSONS_END_MARKER.length).trimStart();
    if (!block) return [before, after].filter(Boolean).join("\n\n");
    return [before, block, after].filter(Boolean).join("\n\n");
  }
  if (!block) return existing;
  return existing ? `${existing}\n\n${block}` : block;
}

module.exports = {
  AUTO_LESSONS_START_MARKER,
  AUTO_LESSONS_END_MARKER,
  MAX_LESSONS,
  MAX_PREAMBLE_LESSONS,
  MAX_PREAMBLE_CHARS,
  resolveConfigDir,
  resolveLessonsStorePath,
  sanitizeLessonText,
  computeLessonHash,
  generalizeFailureSignal,
  loadLessonsStore,
  computeLessonEffectiveness,
  recordFailureLesson,
  markLessonsInjected,
  selectActiveLessonsForPreamble,
  formatLessonsForPreamble,
  upsertAutoLessonsBlock,
};
