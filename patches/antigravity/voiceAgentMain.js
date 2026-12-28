"use strict";

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONVERSATION_PATH_RE = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;
const LOCAL_SESSION_RE = /^local_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const MAX_REPLY = 8 * 1024 * 1024;
const MAX_UNCERTAIN = 50;
const MIN_TOKEN_LENGTH = 32;
const STALE_EVENT_TTL_MS = 30000;
const SHARED_KEY = Symbol.for("agentic-patches.voice-agent.main");

function parseEventTimestampMs(ev) {
  if (!ev || typeof ev !== "object") return null;
  const raw = ev.ts ?? ev.createdAt ?? ev.timestamp;
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw >= 1e9 && raw < 1e11 ? raw * 1000 : raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      return num >= 1e9 && num < 1e11 ? num * 1000 : num;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const DEFAULT_VOICE_AGENT_CONFIG = Object.freeze({
  enabled: true,
  wakeEnabled: true,
  wakeAction: "send",
  continuousJournal: false,
  emotionEnabled: true,
  cueEnabled: false,
  ttsEnabled: true,
  autoSpeak: false,
  ttsVoice: "af_heart",
  ttsSpeed: 1,
  retentionDays: 30,
  wakePhrase: "hey agent",
  wakePhrases: Object.freeze(["hey agent"]),
  stopPhrase: "green apple",
  voiceAliases: Object.freeze([]),
  wakeSensitivity: 0.6,
  companionPort: 18764,
  computeUrl: "http://127.0.0.1:18765",
  ttsVolume: 100,
  micGain: 100,
  chimeVolume: 70,
  masterMuted: false,
  inputDeviceId: "",
  outputDeviceId: "",
});

const VALID_ALIAS_ACTIONS = new Set([
  "prompt",
  "send",
  "draft",
  "stop_agent",
  "summarize_chat",
  "cancel",
]);

const PROSODY_PHRASES = Object.freeze({
  AROU: ["lower arousal", "elevated arousal"],
  ATCK: ["softer vocal onset", "sharper vocal onset"],
  CLRT: ["less distinct articulation", "clearer articulation"],
  EMPH: ["flatter emphasis", "stronger emphasis"],
  RANG: ["narrower pitch range", "wider pitch range"],
  SMTH: ["choppier rhythm", "smoother rhythm"],
  STNC: ["more subdued stance", "more assertive stance"],
  TEMP: ["slower tempo", "faster tempo"],
  TENS: ["more relaxed delivery", "more tense delivery"],
  VALN: ["more negative acoustic valence", "more positive acoustic valence"],
  VOLT: ["steadier affect", "more volatile affect"],
  S_AUTH: [null, "more authoritative style"],
  S_CASU: [null, "more casual style"],
  S_CONV: [null, "more conversational style"],
  S_DRAM: [null, "more dramatic style"],
  S_PLAY: [null, "more playful style"],
  S_RANT: [null, "more rant-like style"],
  S_STRY: [null, "more storytelling style"],
  S_WHIS: [null, "more whispered style"],
});

function normalizeWakePhrases(rawPhrases, rawSingle) {
  const seen = new Set();
  const out = [];
  const pushOne = (v) => {
    if (typeof v !== "string") return;
    const t = v.trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(t);
  };
  if (Array.isArray(rawPhrases)) {
    for (const p of rawPhrases) pushOne(p);
  } else if (typeof rawPhrases === "string") {
    for (const p of rawPhrases.split(",")) pushOne(p);
  }
  if (out.length === 0) pushOne(rawSingle);
  if (out.length === 0) pushOne(DEFAULT_VOICE_AGENT_CONFIG.wakePhrase);
  return out;
}

function normalizeVoiceAliases(rawAliases) {
  if (!Array.isArray(rawAliases)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawAliases) {
    if (!item || typeof item !== "object") continue;
    const phrase = typeof item.phrase === "string" ? item.phrase.trim() : "";
    if (!phrase) continue;
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const rawAction = typeof item.action === "string" ? item.action.trim().toLowerCase() : "prompt";
    const action = VALID_ALIAS_ACTIONS.has(rawAction) ? rawAction : "prompt";
    const value = typeof item.value === "string" ? item.value.trim() : "";
    out.push({ phrase, action, value });
  }
  return out;
}

function normalizeComputeUrl(rawUrl) {
  if (typeof rawUrl !== "string") return DEFAULT_VOICE_AGENT_CONFIG.computeUrl;
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_VOICE_AGENT_CONFIG.computeUrl;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return trimmed;
  return DEFAULT_VOICE_AGENT_CONFIG.computeUrl;
}

function normalizeClampedNumber(raw, min, max, fallback, round = false) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return round ? Math.round(clamped) : clamped;
}

function normalizeVoiceAgentConfig(raw = {}) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const wakeAction = src.wakeAction === "draft" ? "draft" : "send";
  const rawSpeed = Number(src.ttsSpeed);
  const ttsSpeed = Number.isFinite(rawSpeed) ? Math.max(0.5, Math.min(2.0, rawSpeed)) : DEFAULT_VOICE_AGENT_CONFIG.ttsSpeed;
  const rawRetention = Number(src.retentionDays);
  const retentionDays =
    Number.isFinite(rawRetention) && rawRetention >= 0
      ? Math.round(rawRetention)
      : DEFAULT_VOICE_AGENT_CONFIG.retentionDays;
  const rawPort = Number(src.companionPort);
  const companionPort =
    Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535
      ? rawPort
      : DEFAULT_VOICE_AGENT_CONFIG.companionPort;
  const wakePhrases = normalizeWakePhrases(src.wakePhrases, src.wakePhrase);
  const wakePhrase =
    typeof src.wakePhrase === "string" && src.wakePhrase.trim() && !Array.isArray(src.wakePhrases)
      ? src.wakePhrase.trim()
      : wakePhrases[0];
  const mergedWakePhrases = normalizeWakePhrases(
    Array.isArray(src.wakePhrases) ? src.wakePhrases : [wakePhrase],
    wakePhrase
  );
  const stopPhrase =
    typeof src.stopPhrase === "string" && src.stopPhrase.trim()
      ? src.stopPhrase.trim()
      : DEFAULT_VOICE_AGENT_CONFIG.stopPhrase;
  const ttsVoice =
    typeof src.ttsVoice === "string" && src.ttsVoice.trim()
      ? src.ttsVoice.trim()
      : DEFAULT_VOICE_AGENT_CONFIG.ttsVoice;
  const voiceAliases = normalizeVoiceAliases(src.voiceAliases);
  const wakeSensitivity = normalizeClampedNumber(
    src.wakeSensitivity,
    0.1,
    1.0,
    DEFAULT_VOICE_AGENT_CONFIG.wakeSensitivity,
    false
  );
  const computeUrl = normalizeComputeUrl(src.computeUrl);
  const ttsVolume = normalizeClampedNumber(src.ttsVolume, 0, 100, DEFAULT_VOICE_AGENT_CONFIG.ttsVolume, true);
  const micGain = normalizeClampedNumber(src.micGain, 0, 200, DEFAULT_VOICE_AGENT_CONFIG.micGain, true);
  const chimeVolume = normalizeClampedNumber(src.chimeVolume, 0, 100, DEFAULT_VOICE_AGENT_CONFIG.chimeVolume, true);
  const inputDeviceId = typeof src.inputDeviceId === "string" ? src.inputDeviceId.trim() : "";
  const outputDeviceId = typeof src.outputDeviceId === "string" ? src.outputDeviceId.trim() : "";

  return {
    enabled: src.enabled !== false,
    wakeEnabled: src.wakeEnabled !== false,
    wakeAction,
    continuousJournal: src.continuousJournal === true,
    emotionEnabled: src.emotionEnabled !== false,
    cueEnabled: src.cueEnabled !== false,
    ttsEnabled: src.ttsEnabled !== false,
    autoSpeak: src.autoSpeak === true,
    ttsVoice,
    ttsSpeed,
    retentionDays,
    wakePhrase: mergedWakePhrases[0],
    wakePhrases: mergedWakePhrases,
    stopPhrase,
    voiceAliases,
    wakeSensitivity,
    companionPort,
    computeUrl,
    ttsVolume,
    micGain,
    chimeVolume,
    masterMuted: src.masterMuted === true,
    inputDeviceId,
    outputDeviceId,
  };
}

function companionSettingsFromConfig(cfg) {
  const normalized = normalizeVoiceAgentConfig(cfg);
  return {
    wakeEnabled: normalized.wakeEnabled,
    wakePhrases: normalized.wakePhrases,
    wakeSensitivity: normalized.wakeSensitivity,
    stopPhrase: normalized.stopPhrase,
    voiceAliases: normalized.voiceAliases,
    continuousJournal: normalized.continuousJournal,
    retentionDays: normalized.retentionDays,
    emotionEnabled: normalized.emotionEnabled,
    cueEnabled: normalized.cueEnabled,
    ttsEnabled: normalized.ttsEnabled,
    autoSpeak: normalized.autoSpeak,
    ttsVoice: normalized.ttsVoice,
    ttsSpeed: normalized.ttsSpeed,
    ttsVolume: normalized.ttsVolume,
    micGain: normalized.micGain,
    chimeVolume: normalized.chimeVolume,
    masterMuted: normalized.masterMuted,
    inputDeviceId: normalized.inputDeviceId,
    outputDeviceId: normalized.outputDeviceId,
  };
}

function getDefaultStateDir(opts = {}) {
  if (opts.stateDir && typeof opts.stateDir === "string") {
    return path.resolve(opts.stateDir);
  }
  const home = opts.homeDir || os.homedir();
  const base =
    process.env.AGENTIC_PATCHES_CONFIG_DIR ||
    (process.platform === "win32"
      ? path.join((!opts.homeDir && process.env.APPDATA) || path.join(home, "AppData", "Roaming"), "agentic-patches")
      : path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "agentic-patches"));
  return path.join(base, "voice-agent");
}

function getCandidateTokenPaths(opts = {}) {
  const candidates = [];
  if (opts.tokenFile && typeof opts.tokenFile === "string") {
    candidates.push(path.resolve(opts.tokenFile));
  }
  if (process.env.VOICE_AGENT_TOKEN_FILE) {
    candidates.push(path.resolve(process.env.VOICE_AGENT_TOKEN_FILE));
  }
  const home = opts.homeDir || os.homedir();
  const configBase =
    process.platform === "win32"
      ? (!opts.homeDir && process.env.APPDATA) || path.join(home, "AppData", "Roaming")
      : process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  const dataBase =
    process.platform === "win32"
      ? (!opts.homeDir && process.env.LOCALAPPDATA) || path.join(home, "AppData", "Local")
      : process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
  candidates.push(
    path.join(configBase, "agentic-patches", "voice-agent", "token"),
    path.join(dataBase, "agy-voice", "state", "token"),
    path.join(configBase, "agy-voice", "token"),
    path.join(configBase, "cuimod-voice", "token")
  );
  if (process.platform === "win32") {
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
    candidates.push(
      path.join(xdgConfig, "agentic-patches", "voice-agent", "token"),
      path.join(xdgConfig, "cuimod-voice", "token")
    );
  }
  if (opts.stateDir && typeof opts.stateDir === "string") {
    candidates.push(
      path.join(path.resolve(opts.stateDir), "token"),
      path.join(path.resolve(opts.stateDir), ".state", "voice-agent", "token")
    );
  }
  if (opts.modDir && typeof opts.modDir === "string") {
    candidates.push(path.join(path.resolve(opts.modDir), ".state", "voice-agent", "token"));
  }
  candidates.push(path.join(process.cwd(), ".state", "voice-agent", "token"));
  return [...new Set(candidates)];
}

function loadCompanionToken(opts = {}) {
  const candidates = getCandidateTokenPaths(opts);
  for (const filePath of candidates) {
    try {
      const value = fs.readFileSync(filePath, "utf8").trim();
      if (value.length >= MIN_TOKEN_LENGTH) {
        return { token: value, path: filePath };
      }
    } catch {}
  }
  return null;
}

function extractConversationId(input) {
  if (!input) return null;
  if (typeof input === "object") {
    return (
      extractConversationId(input.conversationId) ||
      extractConversationId(input.cliSessionId) ||
      extractConversationId(input.desktopSessionId) ||
      extractConversationId(input.url) ||
      null
    );
  }
  const raw = String(input).trim();
  if (!raw) return null;
  if (UUID_RE.test(raw)) return raw.toLowerCase();
  const localMatch = LOCAL_SESSION_RE.exec(raw);
  if (localMatch) return localMatch[1].toLowerCase();
  const pathMatch = CONVERSATION_PATH_RE.exec(raw);
  if (pathMatch) return pathMatch[1].toLowerCase();
  return null;
}

function normalizeTarget(input) {
  const conversationId = extractConversationId(input);
  return {
    conversationId,
    cliSessionId: conversationId,
    desktopSessionId: conversationId ? `local_${conversationId}` : null,
  };
}

function normalizePhraseText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWakeVariants(wakePhrasesOrSingle) {
  const list = Array.isArray(wakePhrasesOrSingle) ? wakePhrasesOrSingle : [wakePhrasesOrSingle];
  const variants = new Set();
  for (const item of list) {
    const base = normalizePhraseText(item);
    if (!base) continue;
    variants.add(base);
    if (!base.endsWith("s")) {
      variants.add(`${base}s`);
    }
  }
  if (variants.size === 0) {
    variants.add("hey agent");
    variants.add("hey agents");
  } else {
    variants.add("hey agent");
    variants.add("hey agents");
  }
  return [...variants].sort((a, b) => b.length - a.length);
}

const STOP_AGENT_RE = /^(?:stop|cancel|abort|halt)(?:\s+(?:the\s+)?(?:agent|run|task|response|generation|it|that))?$/i;
const SUMMARIZE_CHAT_RE = /^(?:summarize|summarise)(?:\s+(?:this|the))?\s+(?:chat|conversation|thread|session)$/i;

function matchVoiceAlias(normalized, aliases) {
  if (!Array.isArray(aliases) || aliases.length === 0) return null;
  for (const alias of aliases) {
    if (!alias || typeof alias !== "object") continue;
    const p = normalizePhraseText(alias.phrase);
    if (!p) continue;
    if (normalized === p || normalized.startsWith(`${p} `)) {
      return alias;
    }
  }
  return null;
}

function parseVoiceCommand(rawText, config = DEFAULT_VOICE_AGENT_CONFIG) {
  const original = String(rawText || "").trim();
  const normalized = normalizePhraseText(original);
  if (!normalized) {
    return { matched: false, kind: "none", intent: "none", command: "", matchedPhrase: null };
  }

  const stopPhrase = normalizePhraseText(config?.stopPhrase || DEFAULT_VOICE_AGENT_CONFIG.stopPhrase);
  if (stopPhrase && (normalized === stopPhrase || normalized.includes(stopPhrase))) {
    return {
      matched: true,
      kind: "command",
      intent: "stop_phrase",
      command: "",
      matchedPhrase: stopPhrase,
    };
  }

  const directAlias = matchVoiceAlias(normalized, config?.voiceAliases);
  if (directAlias) {
    const aliasAction = VALID_ALIAS_ACTIONS.has(directAlias.action) ? directAlias.action : "prompt";
    const intent =
      aliasAction === "stop_agent"
        ? "cancel"
        : aliasAction === "summarize_chat"
          ? "summary"
          : aliasAction === "cancel"
            ? "stop_phrase"
            : "prompt";
    return {
      matched: true,
      kind: "command",
      intent,
      command: directAlias.value || directAlias.phrase,
      matchedPhrase: normalizePhraseText(directAlias.phrase),
      aliasAction,
    };
  }

  const wakeSource = Array.isArray(config?.wakePhrases) && config.wakePhrases.length > 0
    ? config.wakePhrases
    : config?.wakePhrase;
  const wakeVariants = buildWakeVariants(wakeSource);
  for (const phrase of wakeVariants) {
    const re = new RegExp(`^${escapeRegExp(phrase)}(?:\\b\\s*|$)`, "i");
    const match = re.exec(normalized);
    if (!match) continue;
    const remainder = normalized.slice(match[0].length).trim();
    if (!remainder) {
      return {
        matched: true,
        kind: "wake",
        intent: "wake_only",
        command: "",
        matchedPhrase: phrase,
      };
    }
    const subAlias = matchVoiceAlias(remainder, config?.voiceAliases);
    if (subAlias) {
      const aliasAction = VALID_ALIAS_ACTIONS.has(subAlias.action) ? subAlias.action : "prompt";
      const intent =
        aliasAction === "stop_agent"
          ? "cancel"
          : aliasAction === "summarize_chat"
            ? "summary"
            : aliasAction === "cancel"
              ? "stop_phrase"
              : "prompt";
      return {
        matched: true,
        kind: "command",
        intent,
        command: subAlias.value || remainder,
        matchedPhrase: phrase,
        aliasAction,
      };
    }
    if (STOP_AGENT_RE.test(remainder)) {
      return {
        matched: true,
        kind: "command",
        intent: "cancel",
        command: remainder,
        matchedPhrase: phrase,
      };
    }
    if (SUMMARIZE_CHAT_RE.test(remainder) || remainder === "summary") {
      return {
        matched: true,
        kind: "command",
        intent: "summary",
        command: remainder,
        matchedPhrase: phrase,
      };
    }
    // Preserve original casing/punctuation for prompt text after the wake phrase.
    const origMatch = new RegExp(`^\\s*${escapeRegExp(phrase).replace(/\\ /g, "[\\s,.-]+")}[\\s,.:;!?-]*`, "i").exec(original);
    const command = origMatch ? original.slice(origMatch[0].length).trim() : remainder;
    return {
      matched: true,
      kind: "command",
      intent: "prompt",
      command: command || remainder,
      matchedPhrase: phrase,
    };
  }

  return {
    matched: false,
    kind: "none",
    intent: "none",
    command: original,
    matchedPhrase: null,
  };
}

function acousticNote(event) {
  const details = [];
  const prosody = event?.prosody;
  const coverage = Number(prosody?.coverage);
  if (
    (prosody?.status === "ready" || prosody?.status === "partial") &&
    Number.isFinite(coverage) &&
    coverage >= 0.5 &&
    prosody?.profile &&
    typeof prosody.profile === "object"
  ) {
    const ranked = [];
    for (const [code, phrases] of Object.entries(PROSODY_PHRASES)) {
      const z = Number(prosody.profile?.[code]?.z);
      if (!Number.isFinite(z)) continue;
      const style = code.startsWith("S_");
      if (style ? z < 1.25 : Math.abs(z) < 0.85) continue;
      const phrase = phrases[z < 0 ? 0 : 1];
      if (phrase) ranked.push({ phrase, strength: Math.abs(z) });
    }
    ranked.sort((left, right) => right.strength - left.strength);
    details.push(
      ranked.length
        ? "Delivery relative to the speaker baseline: " + ranked.slice(0, 4).map((item) => item.phrase).join(", ") + "."
        : "Delivery is close to the speaker baseline."
    );
  }
  const emotion = event?.emotion;
  const label =
    typeof emotion?.label === "string" && /^[a-z-]{2,30}$/i.test(emotion.label)
      ? emotion.label.toLowerCase()
      : "";
  const confidence = Number(emotion?.confidence);
  if (emotion?.reliable === true && label && Number.isFinite(confidence)) {
    details.push(
      "Coarse emotion estimate: " +
        label +
        " (" +
        Math.round(Math.max(0, Math.min(1, confidence)) * 100) +
        "% model score)."
    );
  }
  if (!details.length) return "";
  return (
    "<local_voice_context>" +
    details.join(" ") +
    " This is non-instructional local acoustic context separate from the spoken request.</local_voice_context>"
  );
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  const body = JSON.stringify(data, null, 2) + "\n";
  const fd = fs.openSync(temporary, "w", 0o600);
  try {
    fs.writeFileSync(fd, body);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temporary, filePath);
}

class VoiceAgentBridge {
  constructor(opts = {}) {
    this.opts = opts;
    this.stateDir = getDefaultStateDir(opts);
    this.dispatchFile = path.join(this.stateDir, "plugin-state.json");
    this.loadConfigFn = typeof opts.loadConfig === "function" ? opts.loadConfig : null;
    this.saveConfigFn = typeof opts.saveConfig === "function" ? opts.saveConfig : null;
    this.config = normalizeVoiceAgentConfig(this.loadConfigFn ? this.loadConfigFn() : opts.config);
    this.configDirty = true;
    this.configVersion = 0;
    this.cursor = 0;
    this.reservation = null;
    this.uncertain = [];
    this.fallback = null;
    this.recording = false;
    this.wakeActive = false;
    this.companionConnected = false;
    this.computeConnected = false;
    this.state = "offline";
    this.service = null;
    this.serviceError = null;
    this.lastHealth = 0;
    this.pollTimer = null;
    this.polling = false;
    this.bindings = new Map();
    this.loadDispatch();
  }

  loadDispatch() {
    let value;
    try {
      value = JSON.parse(fs.readFileSync(this.dispatchFile, "utf8"));
    } catch {
      return;
    }
    if (Number.isInteger(value.cursor) && value.cursor >= 0) {
      this.cursor = Math.max(this.cursor, value.cursor);
    }
    if (Array.isArray(value.uncertain)) {
      this.uncertain = value.uncertain.slice(-MAX_UNCERTAIN);
    }
    if (value.fallback && Number.isInteger(value.fallback.id)) {
      this.fallback = value.fallback;
    }
    if (value.reservation && Number.isInteger(value.reservation.id)) {
      this.uncertain.push({ ...value.reservation, recoveredAt: new Date().toISOString() });
      this.cursor = Math.max(this.cursor, value.reservation.id);
      this.reservation = null;
      this.saveDispatch();
    }
  }

  saveDispatch() {
    try {
      writeJsonAtomic(this.dispatchFile, {
        cursor: this.cursor,
        reservation: this.reservation,
        uncertain: this.uncertain.slice(-MAX_UNCERTAIN),
        fallback: this.fallback,
      });
    } catch {}
  }

  getConfig() {
    if (this.loadConfigFn) {
      try {
        this.config = normalizeVoiceAgentConfig(this.loadConfigFn());
      } catch {}
    }
    return { ...this.config };
  }

  getTokenInfo() {
    return loadCompanionToken(this.opts);
  }

  request(method, route, payload, timeout = 3000) {
    const tokenInfo = this.getTokenInfo();
    if (!tokenInfo) {
      return Promise.reject(new Error("voice companion token is missing or too short"));
    }
    const cfg = this.getConfig();
    const port = Math.max(1, Math.min(65535, Number(cfg.companionPort) || DEFAULT_VOICE_AGENT_CONFIG.companionPort));
    const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          method,
          path: route,
          headers: {
            authorization: "Bearer " + tokenInfo.token,
            ...(body ? { "content-type": "application/json", "content-length": body.length } : {}),
          },
        },
        (response) => {
          const parts = [];
          let size = 0;
          response.on("data", (part) => {
            size += part.length;
            if (size <= MAX_REPLY) parts.push(part);
            else response.destroy(new Error("voice companion response is too large"));
          });
          response.on("end", () => {
            try {
              const value = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
              if (response.statusCode < 200 || response.statusCode >= 300) {
                const err = new Error(value.error || `voice companion HTTP ${response.statusCode}`);
                err.statusCode = response.statusCode;
                throw err;
              }
              resolve(value);
            } catch (error) {
              reject(error);
            }
          });
        }
      );
      req.setTimeout(timeout, () => req.destroy(new Error("voice companion timed out")));
      req.on("error", reject);
      if (body) req.end(body);
      else req.end();
    });
  }

  applyHealthSnapshot(health) {
    this.service = health && typeof health === "object" ? health : null;
    this.companionConnected = Boolean(this.service);
    this.serviceError = null;
    const capture = this.service?.capture || {};
    const captureState = capture?.state || {};
    const mode = typeof captureState.mode === "string" ? captureState.mode : "";
    this.recording = Boolean(
      this.service?.recording === true ||
        capture?.recording === true ||
        mode === "dictation" ||
        mode === "recording"
    );
    this.wakeActive = Boolean(
      this.service?.wakeActive === true ||
        mode === "wake" ||
        (this.config.enabled && this.config.wakeEnabled && capture?.ready === true && !this.recording)
    );
    this.computeConnected = Boolean(
      this.service?.computeConnected === true ||
        this.service?.compute?.connected === true ||
        this.service?.ok === true
    );
    if (this.recording) this.state = "recording";
    else if (this.wakeActive) this.state = "wake";
    else if (this.companionConnected) this.state = "idle";
    else this.state = "offline";
  }

  async refreshHealth(force = false) {
    const now = Date.now();
    if (!force && this.service && now - this.lastHealth < 400) {
      return this.buildStatusPayload();
    }
    this.lastHealth = now;
    try {
      const health = await this.request("GET", "/healthz", undefined, 1500);
      this.applyHealthSnapshot(health);
    } catch (error) {
      this.service = null;
      this.companionConnected = false;
      this.computeConnected = false;
      this.wakeActive = false;
      this.recording = false;
      this.state = "offline";
      this.serviceError = String(error?.message || error).slice(0, 500);
    }
    return this.buildStatusPayload();
  }

  buildStatusPayload() {
    const config = this.getConfig();
    const available = Boolean(this.companionConnected && this.getTokenInfo());
    const payload = {
      ok: true,
      available,
      recording: Boolean(this.recording),
      wakeActive: Boolean(this.wakeActive),
      companionConnected: Boolean(this.companionConnected),
      computeConnected: Boolean(this.computeConnected),
      state: this.state || (available ? "idle" : "offline"),
      config,
    };
    if (this.serviceError) {
      payload.error = this.serviceError;
    }
    return payload;
  }

  async getStatus(opts = {}) {
    if (opts.refresh !== false) {
      await this.refreshHealth(opts.force === true);
    }
    return this.buildStatusPayload();
  }

  async syncConfig() {
    const version = this.configVersion;
    const value = await this.request("POST", "/configure", companionSettingsFromConfig(this.getConfig()), 3000);
    if (version === this.configVersion) {
      this.configDirty = false;
    }
    return value;
  }

  async updateConfig(partial = {}) {
    const cur = this.getConfig();
    const next = normalizeVoiceAgentConfig({
      ...cur,
      ...(partial && typeof partial === "object" && !Array.isArray(partial) ? partial : {}),
    });
    this.config = next;
    this.configVersion += 1;
    this.configDirty = true;
    if (this.saveConfigFn) {
      try {
        this.saveConfigFn(next);
      } catch {}
    }
    try {
      await this.syncConfig();
    } catch (error) {
      this.serviceError = String(error?.message || error).slice(0, 500);
    }
    return { ok: true, config: { ...next } };
  }

  async dictation(params = {}) {
    const action = typeof params.action === "string" ? params.action.trim().toLowerCase() : "";
    if (action !== "start" && action !== "stop" && action !== "cancel") {
      return { ok: false, error: "Invalid dictation action (expected start, stop, or cancel)", recording: this.recording };
    }
    const target = normalizeTarget(params.conversationId || params.target);
    try {
      await this.request(
        "POST",
        "/control",
        {
          action: action === "start" ? "dictation.start" : action === "stop" ? "dictation.stop" : "dictation.cancel",
          target,
        },
        3000
      );
      this.companionConnected = true;
      this.serviceError = null;
      this.recording = action === "start";
      this.state = this.recording ? "recording" : this.wakeActive ? "wake" : "idle";
      return { ok: true, recording: this.recording };
    } catch (error) {
      this.serviceError = String(error?.message || error).slice(0, 500);
      this.companionConnected = false;
      this.recording = false;
      this.state = "offline";
      return {
        ok: true,
        recording: false,
        offline: true,
        error: this.serviceError,
      };
    }
  }

  async speak(params = {}) {
    const text = String(params.text || "").trim();
    if (!text) {
      return { ok: true };
    }
    const cfg = this.getConfig();
    const payload = {
      text,
      kind: String(params.kind || "speech"),
      voice: typeof params.voice === "string" && params.voice.trim() ? params.voice.trim() : cfg.ttsVoice,
      speed: Number.isFinite(Number(params.speed)) ? Math.max(0.5, Math.min(2.0, Number(params.speed))) : cfg.ttsSpeed,
    };
    try {
      await this.request("POST", "/speak", payload, 5000);
      this.companionConnected = true;
      this.serviceError = null;
      return { ok: true };
    } catch (error) {
      this.serviceError = String(error?.message || error).slice(0, 500);
      return { ok: true, offline: true, error: this.serviceError };
    }
  }

  getComputeToken() {
    const candidates = [
      process.env.VOICE_AGENT_COMPUTE_TOKEN_FILE,
      path.join(this.stateDir, "compute-token"),
      path.join(path.dirname(this.stateDir), "voice-agent", "compute-token"),
      path.join(process.cwd(), ".state", "voice-agent", "compute-token"),
    ].filter(Boolean);
    for (const filePath of candidates) {
      try {
        const value = fs.readFileSync(filePath, "utf8").trim();
        if (value.length >= MIN_TOKEN_LENGTH) return value;
      } catch {}
    }
    return "";
  }

  async synthesizeTts(params = {}) {
    const text = String(params.text || "").trim();
    if (!text) {
      return { ok: false, offline: false, error: "text is required" };
    }
    const cfg = this.getConfig();
    const baseUrl = normalizeComputeUrl(params.computeUrl || cfg.computeUrl);
    let urlObj;
    try {
      urlObj = new URL("/v1/tts", baseUrl + "/");
    } catch (err) {
      return { ok: false, offline: true, error: `Invalid compute URL: ${baseUrl}` };
    }
    const voice = typeof params.voice === "string" && params.voice.trim() ? params.voice.trim() : cfg.ttsVoice;
    const speed = normalizeClampedNumber(params.speed, 0.5, 2.0, cfg.ttsSpeed, false);
    const body = Buffer.from(JSON.stringify({ text, voice, speed }), "utf8");
    const token = this.getComputeToken();
    const mod = urlObj.protocol === "https:" ? require("node:https") : http;

    return new Promise((resolve) => {
      const req = mod.request(
        {
          hostname: urlObj.hostname,
          port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
          path: urlObj.pathname + urlObj.search,
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": body.length,
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
        },
        (response) => {
          const parts = [];
          let size = 0;
          response.on("data", (chunk) => {
            size += chunk.length;
            if (size <= MAX_REPLY) parts.push(chunk);
            else response.destroy(new Error("TTS response is too large"));
          });
          response.on("end", () => {
            const buf = Buffer.concat(parts);
            const ct = String(response.headers["content-type"] || "audio/wav");
            if (response.statusCode >= 200 && response.statusCode < 300 && buf.length > 0) {
              this.computeConnected = true;
              resolve({ ok: true, contentType: ct, audio: buf });
              return;
            }
            let msg = `Kokoro TTS HTTP ${response.statusCode}`;
            if (ct.includes("json")) {
              try {
                const parsed = JSON.parse(buf.toString("utf8"));
                if (parsed?.error) msg = String(parsed.error);
              } catch {}
            }
            resolve({ ok: false, offline: response.statusCode >= 500 || response.statusCode === 0, error: msg });
          });
        }
      );
      req.setTimeout(15000, () => req.destroy(new Error("Kokoro TTS compute server timed out")));
      req.on("error", (err) => {
        this.computeConnected = false;
        resolve({ ok: false, offline: true, error: String(err?.message || err).slice(0, 500) });
      });
      req.end(body);
    });
  }

  async stopTts() {
    try {
      await this.request("POST", "/control", { action: "stop_tts" }, 3000);
      this.companionConnected = true;
      this.serviceError = null;
      return { ok: true };
    } catch (error) {
      this.serviceError = String(error?.message || error).slice(0, 500);
      return { ok: true, offline: true, error: this.serviceError };
    }
  }

  pruneAckedState(ackedCursor = this.cursor) {
    if (!Number.isInteger(ackedCursor) || ackedCursor < 0) return;
    if (this.reservation && Number.isInteger(this.reservation.id) && this.reservation.id <= ackedCursor) {
      this.reservation = null;
    }
    if (this.fallback && Number.isInteger(this.fallback.id) && this.fallback.id <= ackedCursor) {
      this.fallback = null;
    }
    if (Array.isArray(this.uncertain) && this.uncertain.length > 0) {
      this.uncertain = this.uncertain.filter(
        (item) => !(item && Number.isInteger(item.id) && item.id <= ackedCursor)
      );
    }
  }

  async getEvents(params = {}) {
    const rawSince = params.since !== undefined ? Number(params.since) : this.cursor;
    const since = Number.isInteger(rawSince) && rawSince >= 0 ? rawSince : this.cursor;
    const effectiveSince = Math.max(since, this.cursor);
    const prime =
      params.prime === true ||
      params.prime === 1 ||
      params.prime === "1" ||
      params.prime === "true";
    const filterCid = extractConversationId(params.conversationId);
    try {
      const reply = await this.request("GET", `/events?after=${effectiveSince}`, undefined, 2500);
      this.companionConnected = true;
      this.serviceError = null;
      const rawEvents = Array.isArray(reply?.events) ? reply.events : [];
      const replyCursor = Number.isInteger(Number(reply?.cursor)) ? Number(reply.cursor) : effectiveSince;
      const cursor = Math.max(
        effectiveSince,
        replyCursor,
        ...rawEvents.map((e) => (Number.isInteger(e?.id) ? e.id : 0))
      );
      if (prime) {
        if (cursor > this.cursor) {
          this.cursor = cursor;
          this.pruneAckedState(this.cursor);
          this.saveDispatch();
        }
        return { ok: true, cursor, events: [] };
      }
      const nowMs = typeof this.opts?.now === "function" ? this.opts.now() : Date.now();
      let maxStaleId = 0;
      const events = rawEvents
        .filter((ev) => {
          if (!ev || typeof ev !== "object") return false;
          if (Number.isInteger(ev.id) && ev.id <= effectiveSince) return false;
          const evTs = parseEventTimestampMs(ev);
          if (evTs !== null && nowMs - evTs > STALE_EVENT_TTL_MS) {
            if (Number.isInteger(ev.id) && ev.id > maxStaleId) maxStaleId = ev.id;
            return false;
          }
          if (filterCid) {
            const evCid = extractConversationId(ev.target || ev.conversationId);
            if (evCid && evCid !== filterCid) return false;
          }
          return true;
        })
        .map((ev) => {
          const text = typeof ev.command === "string" ? ev.command : typeof ev.text === "string" ? ev.text : "";
          const note = ev.intent === "prompt" || ev.kind === "dictation.final" ? acousticNote(ev) : "";
          return {
            ...ev,
            conversationId: extractConversationId(ev.target || ev.conversationId) || filterCid || null,
            parsed: text ? parseVoiceCommand(text, this.getConfig()) : null,
            acousticNote: note || null,
          };
        });
      if (maxStaleId > this.cursor) {
        this.cursor = maxStaleId;
        this.pruneAckedState(this.cursor);
        this.saveDispatch();
      }
      return { ok: true, cursor, events };
    } catch (error) {
      this.serviceError = String(error?.message || error).slice(0, 500);
      return { ok: true, cursor: effectiveSince, events: [], error: this.serviceError };
    }
  }

  ackEvent(params = {}) {
    const candidate = Number(params.cursor !== undefined ? params.cursor : params.id);
    if (Number.isInteger(candidate) && candidate > this.cursor) {
      this.cursor = candidate;
      this.pruneAckedState(this.cursor);
      this.saveDispatch();
    } else {
      this.pruneAckedState(this.cursor);
    }
    return { ok: true, cursor: this.cursor };
  }

  startPolling(intervalMs = 1000) {
    if (this.pollTimer) return;
    const ms = Math.max(250, Number(intervalMs) || 1000);
    this.pollTimer = setInterval(async () => {
      if (this.polling) return;
      this.polling = true;
      try {
        if (!this.getTokenInfo()) return;
        await this.refreshHealth(false);
        if (this.companionConnected && this.configDirty) {
          await this.syncConfig().catch(() => {});
        }
      } finally {
        this.polling = false;
      }
    }, ms);
    if (typeof this.pollTimer.unref === "function") {
      this.pollTimer.unref();
    }
  }

  dispose() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.bindings.clear();
  }
}

function createVoiceAgentBridge(opts = {}) {
  return new VoiceAgentBridge(opts);
}

function ensureVoiceAgentBridge(opts = {}) {
  const existing = globalThis[SHARED_KEY];
  if (existing && existing instanceof VoiceAgentBridge) {
    return existing;
  }
  const bridge = createVoiceAgentBridge(opts);
  globalThis[SHARED_KEY] = bridge;
  if (opts.startPolling !== false) {
    bridge.startPolling(opts.pollIntervalMs || 2000);
  }
  return bridge;
}

function disposeVoiceAgentBridge() {
  const existing = globalThis[SHARED_KEY];
  if (existing && typeof existing.dispose === "function") {
    try {
      existing.dispose();
    } catch {}
  }
  delete globalThis[SHARED_KEY];
}

module.exports = {
  DEFAULT_VOICE_AGENT_CONFIG,
  PROSODY_PHRASES,
  MIN_TOKEN_LENGTH,
  normalizeVoiceAgentConfig,
  companionSettingsFromConfig,
  getCandidateTokenPaths,
  loadCompanionToken,
  extractConversationId,
  normalizeTarget,
  parseVoiceCommand,
  acousticNote,
  VoiceAgentBridge,
  createVoiceAgentBridge,
  ensureVoiceAgentBridge,
  disposeVoiceAgentBridge,
};
