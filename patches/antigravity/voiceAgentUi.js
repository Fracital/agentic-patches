/* antigravity :: voiceAgentUi.js
 *
 * Renderer UI for the "Hey Agent" local voice mod.
 * Intercepts Antigravity's composer microphone button in capture phase so the
 * local companion handles dictation, wake commands, and Kokoro TTS through
 * accountProxy.js (/_agy/voice/*), with Web Audio, speechSynthesis, and
 * SpeechRecognition fallbacks when companion/compute servers are offline.
 */
(() => {
  "use strict";

  const DEFAULT_VOICE_CONFIG = Object.freeze({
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

  const KOKORO_VOICES = Object.freeze([
    { value: "af_heart", label: "af_heart (US Female, warm)" },
    { value: "af_bella", label: "af_bella (US Female, bright)" },
    { value: "af_nicole", label: "af_nicole (US Female, soft)" },
    { value: "af_sarah", label: "af_sarah (US Female, clear)" },
    { value: "af_sky", label: "af_sky (US Female, light)" },
    { value: "am_adam", label: "am_adam (US Male, steady)" },
    { value: "am_michael", label: "am_michael (US Male, deep)" },
    { value: "bf_emma", label: "bf_emma (UK Female)" },
    { value: "bf_isabella", label: "bf_isabella (UK Female)" },
    { value: "bm_george", label: "bm_george (UK Male)" },
    { value: "bm_lewis", label: "bm_lewis (UK Male)" },
  ]);

  const ALIAS_ACTIONS = Object.freeze([
    { value: "prompt", label: "Run prompt" },
    { value: "send", label: "Send text" },
    { value: "draft", label: "Draft text" },
    { value: "stop_agent", label: "Stop agent" },
    { value: "summarize_chat", label: "Summarize chat" },
    { value: "cancel", label: "Cancel dictation" },
  ]);

  const VALID_ALIAS_ACTIONS = new Set(ALIAS_ACTIONS.map((a) => a.value));

  const VOICE_ATTR = "data-agy-voice";
  const VOICE_PILL_ID = "agy-voice-agent-pill";
  const VOICE_CARD_ATTR = "data-agy-voice-card";
  const VOICE_MIC_LABEL_RE = /\b(dictat|mic(?:rophone)?|voice\s+(?:input|dictation|mode)|start\s+dictation|stop\s+dictation)\b/i;
  const VOICE_NON_MIC_CONTAINER_SEL =
    `[${VOICE_CARD_ATTR}="1"], #${VOICE_PILL_ID}, [role="tab"], [role="tablist"], [role="dialog"], nav, .agy-settings-modal, .agy-settings-shell, .agy-settings-nav, .agy-settings-body`;
  const VOICE_COMPOSER_SEL = '.surface-composer-card, [data-agy-role="composer"]';
  const STOP_AGENT_RE = /\b(?:stop|cancel|halt)\s+(?:the\s+)?agent\b/i;
  const SUMMARIZE_CHAT_RE = /\b(?:summariz(?:e|ing)\s+(?:this\s+)?chat|summary\s+of\s+(?:this\s+)?chat)\b/i;
  const PRE_MOUNT_GRACE_MS = 5000;
  const STALE_EVENT_TTL_MS = 30000;
  const ACTIVATION_EVENTS = [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "touchstart",
    "touchend",
    "click",
    "keydown",
    "keyup",
  ];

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
    if (out.length === 0) pushOne(DEFAULT_VOICE_CONFIG.wakePhrase);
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

  function clampNum(raw, min, max, fallback, round = false) {
    if (raw === undefined || raw === null || raw === "") return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.max(min, Math.min(max, n));
    return round ? Math.round(clamped) : clamped;
  }

  function sanitizeVoiceConfig(raw, base) {
    const out = Object.assign({}, DEFAULT_VOICE_CONFIG, base || {});
    out.wakePhrases = Array.isArray(out.wakePhrases) ? [...out.wakePhrases] : [out.wakePhrase || "hey agent"];
    out.voiceAliases = Array.isArray(out.voiceAliases) ? out.voiceAliases.map((a) => ({ ...a })) : [];
    if (!raw || typeof raw !== "object") return out;
    const boolKeys = [
      "enabled",
      "wakeEnabled",
      "continuousJournal",
      "emotionEnabled",
      "cueEnabled",
      "ttsEnabled",
      "autoSpeak",
      "masterMuted",
    ];
    for (const k of boolKeys) {
      if (typeof raw[k] === "boolean") out[k] = raw[k];
    }
    if (raw.wakeAction === "send" || raw.wakeAction === "draft") {
      out.wakeAction = raw.wakeAction;
    }
    if (typeof raw.ttsVoice === "string" && raw.ttsVoice.trim()) {
      out.ttsVoice = raw.ttsVoice.trim();
    }
    if (raw.wakePhrases !== undefined) {
      out.wakePhrases = normalizeWakePhrases(raw.wakePhrases, raw.wakePhrase || out.wakePhrase);
      out.wakePhrase = out.wakePhrases[0];
    } else if (typeof raw.wakePhrase === "string" && raw.wakePhrase.trim()) {
      out.wakePhrase = raw.wakePhrase.trim();
      out.wakePhrases = normalizeWakePhrases([out.wakePhrase], out.wakePhrase);
    }
    if (raw.voiceAliases !== undefined) {
      out.voiceAliases = normalizeVoiceAliases(raw.voiceAliases);
    }
    if (typeof raw.stopPhrase === "string" && raw.stopPhrase.trim()) {
      out.stopPhrase = raw.stopPhrase.trim();
    }
    if (typeof raw.computeUrl === "string" && raw.computeUrl.trim()) {
      const u = raw.computeUrl.trim().replace(/\/+$/, "");
      if (/^https?:\/\/\S+$/i.test(u)) out.computeUrl = u;
    }
    if (typeof raw.inputDeviceId === "string") {
      out.inputDeviceId = raw.inputDeviceId.trim();
    }
    if (typeof raw.outputDeviceId === "string") {
      out.outputDeviceId = raw.outputDeviceId.trim();
    }
    out.ttsSpeed = clampNum(raw.ttsSpeed, 0.5, 2.0, out.ttsSpeed, false);
    out.wakeSensitivity = clampNum(raw.wakeSensitivity, 0.1, 1.0, out.wakeSensitivity, false);
    out.retentionDays = clampNum(raw.retentionDays, 0, 3650, out.retentionDays, true);
    out.companionPort = clampNum(raw.companionPort, 1024, 65535, out.companionPort, true);
    out.ttsVolume = clampNum(raw.ttsVolume, 0, 100, out.ttsVolume, true);
    out.micGain = clampNum(raw.micGain, 0, 200, out.micGain, true);
    out.chimeVolume = clampNum(raw.chimeVolume, 0, 100, out.chimeVolume, true);
    return out;
  }

  function normalizeSpokenText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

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

  function classifyVoiceCommand(rawText, stopPhrase, config) {
    const cleaned = normalizeSpokenText(rawText);
    if (!cleaned) return { kind: "empty", text: "" };
    const lower = cleaned.toLowerCase().replace(/[.!?]+$/g, "").trim();
    const stopNorm = normalizeSpokenText(stopPhrase || config?.stopPhrase || DEFAULT_VOICE_CONFIG.stopPhrase).toLowerCase();
    if (stopNorm && (lower === stopNorm || lower.endsWith(" " + stopNorm))) {
      return { kind: "cancel", text: "" };
    }
    const aliases = Array.isArray(config?.voiceAliases) ? config.voiceAliases : [];
    for (const alias of aliases) {
      if (!alias || typeof alias.phrase !== "string") continue;
      const ap = normalizeSpokenText(alias.phrase).toLowerCase();
      if (!ap) continue;
      if (lower === ap || lower.startsWith(ap + " ")) {
        if (alias.action === "cancel") return { kind: "cancel", text: "" };
        if (alias.action === "stop_agent") return { kind: "stop_agent", text: cleaned };
        if (alias.action === "summarize_chat") return { kind: "summarize_chat", text: cleaned };
        return {
          kind: "prompt",
          text: alias.value || cleaned,
          action: alias.action === "draft" ? "draft" : alias.action === "send" ? "send" : undefined,
        };
      }
    }
    if (STOP_AGENT_RE.test(lower)) {
      return { kind: "stop_agent", text: cleaned };
    }
    if (SUMMARIZE_CHAT_RE.test(lower)) {
      return { kind: "summarize_chat", text: cleaned };
    }
    return { kind: "prompt", text: cleaned };
  }

  function isVoiceMicButton(button) {
    if (!button || typeof button.getAttribute !== "function") return false;
    if (button.closest?.(VOICE_NON_MIC_CONTAINER_SEL)) return false;
    const role = String(button.getAttribute("role") || "").toLowerCase();
    if (role === "tab") return false;
    const inComposer = Boolean(button.closest?.(VOICE_COMPOSER_SEL));
    const aria = String(button.getAttribute("aria-label") || "");
    const title = String(button.getAttribute("title") || "");
    const testId = String(button.getAttribute("data-testid") || "");
    const combined = `${aria} ${title} ${testId}`;
    if (/\b(settings|menu|close|dismiss|toggle\s+hey\s+agent)\b/i.test(combined)) return false;
    if (testId === "voice-live-pill") return true;
    if (!inComposer) {
      // Outside the composer wrapper (e.g. minimal DOM unit tests), only accept explicit dictation/mic labels.
      const hasComposerInDoc = Boolean(button.ownerDocument?.querySelector?.(VOICE_COMPOSER_SEL));
      if (hasComposerInDoc) return false;
    }
    return VOICE_MIC_LABEL_RE.test(combined);
  }

  function findVoiceMicButton(node) {
    const btn = node?.closest?.("button");
    if (!btn) return null;
    return isVoiceMicButton(btn) ? btn : null;
  }

  function findComposerVoiceMicButton(doc) {
    if (!doc?.querySelector) return null;
    const composer = doc.querySelector(VOICE_COMPOSER_SEL);
    if (!composer?.querySelectorAll) return null;
    const buttons = composer.querySelectorAll("button");
    for (const btn of buttons) {
      if (isVoiceMicButton(btn)) return btn;
    }
    return null;
  }

  function defaultApiFetch(apiPath, opts = {}) {
    const method = opts.method || "GET";
    const headers = Object.assign({ Accept: "application/json" }, opts.headers || {});
    const fetchOpts = { method, headers };
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      fetchOpts.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    return fetch(apiPath, fetchOpts).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    });
  }

  function createVoiceAgentUi(options = {}) {
    const win = options.window || (typeof window !== "undefined" ? window : globalThis);
    const doc = options.document || (typeof document !== "undefined" ? document : null);
    const apiFetch = typeof options.apiFetch === "function" ? options.apiFetch : defaultApiFetch;
    const rawFetch = typeof options.fetch === "function" ? options.fetch : (typeof win?.fetch === "function" ? win.fetch.bind(win) : null);
    const getModEnabled = typeof options.isEnabled === "function" ? options.isEnabled : () => true;
    const getConversationId =
      typeof options.getConversationId === "function" ? options.getConversationId : () => "";
    const statusPollMs = Number(options.statusPollMs) > 0 ? Number(options.statusPollMs) : 2000;
    const eventsPollMs = Number(options.eventsPollMs) > 0 ? Number(options.eventsPollMs) : 1200;

    let config = sanitizeVoiceConfig(options.initialConfig || DEFAULT_VOICE_CONFIG);
    let status = null;
    let recording = false;
    let browserListening = false;
    let speaking = false;
    let micTesting = false;
    let micLevel = 0;
    let busy = false;
    let stateMutationSeq = 0;
    const getNow = typeof options.now === "function" ? options.now : () => Date.now();
    const mountedAtMs = getNow();
    let cursor = 0;
    let cursorPrimed = false;
    let flash = "";
    let flashUntil = 0;
    let lastActivation = 0;
    let disposed = false;
    let statusTimer = null;
    let eventsTimer = null;
    let pillEl = null;
    let pillDotEl = null;
    let pillTextEl = null;
    let statusNodeEl = null;
    let meterFillEl = null;
    let liveFeedbackEl = null;
    let listenBtnEl = null;
    let micTestBtnEl = null;
    let listenersBound = false;

    let audioCtx = null;
    let ttsGainNode = null;
    let activeAudioEl = null;
    let activeAudioUrl = "";
    let activeSpeechRec = null;
    let micStream = null;
    let micAnalyser = null;
    let micGainNode = null;
    let micMeterRaf = null;
    let audioDevices = { inputs: [], outputs: [] };

    const isActive = () => !disposed && getModEnabled() !== false;

    function getEffectiveVolume(percent) {
      if (config.masterMuted) return 0;
      const v = clampNum(percent, 0, 100, 100, false);
      return v / 100;
    }

    function ensureAudioContext() {
      const Ctor = win?.AudioContext || win?.webkitAudioContext;
      if (!Ctor) return null;
      if (!audioCtx) {
        try {
          audioCtx = new Ctor();
          ttsGainNode = audioCtx.createGain();
          ttsGainNode.gain.value = getEffectiveVolume(config.ttsVolume);
          ttsGainNode.connect(audioCtx.destination);
        } catch {
          audioCtx = null;
          ttsGainNode = null;
        }
      }
      if (audioCtx && audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
        void audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    function syncAudioMixerGains() {
      const ttsVol = getEffectiveVolume(config.ttsVolume);
      if (ttsGainNode && ttsGainNode.gain) {
        try { ttsGainNode.gain.value = ttsVol; } catch {}
      }
      if (activeAudioEl) {
        try { activeAudioEl.volume = ttsVol; } catch {}
        if (config.outputDeviceId && typeof activeAudioEl.setSinkId === "function") {
          void activeAudioEl.setSinkId(config.outputDeviceId).catch(() => {});
        }
      }
      if (micGainNode && micGainNode.gain) {
        const gainVal = config.masterMuted ? 0 : clampNum(config.micGain, 0, 200, 100, false) / 100;
        try { micGainNode.gain.value = gainVal; } catch {}
      }
    }

    function playChime(kind = "start") {
      if (!config.cueEnabled || config.masterMuted) return false;
      const vol = getEffectiveVolume(config.chimeVolume) * 0.2;
      if (vol <= 0) return false;
      const ctx = ensureAudioContext();
      if (!ctx || typeof ctx.createOscillator !== "function") return false;
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const now = ctx.currentTime;
        osc.type = "sine";
        osc.frequency.setValueAtTime(kind === "stop" ? 520 : kind === "error" ? 280 : 660, now);
        osc.frequency.exponentialRampToValueAtTime(kind === "stop" ? 390 : kind === "error" ? 220 : 880, now + 0.11);
        gain.gain.setValueAtTime(vol, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.15);
        return true;
      } catch {
        return false;
      }
    }

    function setLiveFeedback(text) {
      if (liveFeedbackEl) liveFeedbackEl.textContent = String(text || "");
    }

    function swallow(ev) {
      ev?.preventDefault?.();
      ev?.stopPropagation?.();
      ev?.stopImmediatePropagation?.();
    }

    function showFlash(text, ms = 1400) {
      flash = String(text || "");
      flashUntil = getNow() + ms;
      paint();
    }

    function computePillView() {
      if (!isActive() || config.enabled === false) return { text: "", kind: "idle" };
      if (getNow() < flashUntil && flash) {
        return { text: flash, kind: recording || browserListening ? "recording" : "ready" };
      }
      if (speaking) return { text: "Speaking", kind: "active" };
      if (browserListening || recording) return { text: "Listening", kind: "recording" };
      if (status?.error) return { text: "Voice offline", kind: "error" };
      if (busy) return { text: recording ? "Finishing..." : "Starting...", kind: "busy" };
      if (status?.state === "speaking") return { text: "Speaking", kind: "active" };
      if (status?.state === "transcribing") return { text: "Transcribing", kind: "busy" };
      if (status?.wakeActive && config.wakeEnabled) return { text: "Hey Agent ready", kind: "wake" };
      if (status && status.companionConnected === false) return { text: "Companion offline", kind: "warning" };
      if (status && status.available === false) return { text: "Voice unavailable", kind: "warning" };
      if (status?.ok) return { text: "Voice ready", kind: "ready" };
      return { text: "", kind: "idle" };
    }

    function formatStatusSummary() {
      if (config.enabled === false) {
        return "Local voice interception is disabled. Native dictation is untouched.";
      }
      const lines = [];
      if (status?.error) {
        lines.push(`Companion: offline (${status.error})`);
      } else if (status?.companionConnected) {
        lines.push("Companion: connected");
      } else {
        lines.push("Companion: waiting");
      }
      lines.push(`Compute: ${status?.computeConnected ? "connected" : "offline"}`);
      const activeState = speaking
        ? "speaking"
        : recording || browserListening
          ? "listening"
          : status?.state || "idle";
      lines.push(`State: ${activeState}`);
      const phrases = Array.isArray(config.wakePhrases) && config.wakePhrases.length
        ? config.wakePhrases.join(", ")
        : config.wakePhrase;
      lines.push(`Wake: ${config.wakeEnabled ? `"${phrases}" (${status?.wakeActive ? "active" : "standby"})` : "disabled"}`);
      lines.push(`TTS: ${config.ttsEnabled ? `${config.ttsVoice} @ ${Number(config.ttsSpeed).toFixed(2)}x` : "disabled"}`);
      if (config.masterMuted) lines.push("Audio: muted");
      return lines.join(" | ");
    }

    function removeStalePill() {
      if (pillEl) {
        try { pillEl.remove(); } catch {}
        pillEl = null;
        pillDotEl = null;
        pillTextEl = null;
      }
      const existing = doc?.getElementById?.(VOICE_PILL_ID);
      if (existing) {
        try { existing.remove(); } catch {}
      }
    }

    function paint() {
      removeStalePill();
      const root = doc?.documentElement;
      if (root?.setAttribute && root?.removeAttribute) {
        const attrVal = !isActive() || config.enabled === false
          ? ""
          : busy
            ? "busy"
            : recording || browserListening
              ? "recording"
              : speaking
                ? "speaking"
                : status?.companionConnected
                  ? "ready"
                  : "";
        if (attrVal) root.setAttribute(VOICE_ATTR, attrVal);
        else root.removeAttribute(VOICE_ATTR);
      }

      // Mirror voice state onto the built-in composer mic button instead of rendering an invented offline badge.
      const micBtn = findComposerVoiceMicButton(doc);
      if (micBtn?.setAttribute && micBtn?.removeAttribute) {
        const btnState = !isActive() || config.enabled === false
          ? ""
          : recording || browserListening
            ? "recording"
            : speaking
              ? "speaking"
              : status?.wakeActive && config.wakeEnabled
                ? "wake"
                : status?.companionConnected
                  ? "ready"
                  : "";
        if (btnState) micBtn.setAttribute("data-agy-voice-state", btnState);
        else micBtn.removeAttribute("data-agy-voice-state");
        if (recording || browserListening) {
          micBtn.setAttribute("aria-pressed", "true");
        } else {
          micBtn.removeAttribute("aria-pressed");
        }
      }

      if (statusNodeEl) {
        statusNodeEl.textContent = formatStatusSummary();
      }
      if (listenBtnEl) {
        listenBtnEl.textContent = recording || browserListening ? "Stop Listening" : "Start Listening";
      }
      if (micTestBtnEl) {
        micTestBtnEl.textContent = micTesting ? "Stop Mic Test" : "Test Mic";
      }
      if (meterFillEl && meterFillEl.style) {
        meterFillEl.style.width = `${Math.max(0, Math.min(100, Math.round(micLevel)))}%`;
      }
    }

    function findActiveComposerInput() {
      if (!doc?.querySelector) return null;
      const active = doc.activeElement;
      if (
        active &&
        (active.tagName === "TEXTAREA" ||
          active.getAttribute?.("contenteditable") === "true" ||
          active.getAttribute?.("role") === "textbox")
      ) {
        return active;
      }
      const composer = doc.querySelector('.surface-composer-card, [data-agy-role="composer"], form');
      const scope = composer || doc;
      return (
        scope.querySelector?.("textarea") ||
        scope.querySelector?.('[contenteditable="true"]') ||
        scope.querySelector?.('[role="textbox"]') ||
        null
      );
    }

    function findSubmitButton(inputEl) {
      const scope =
        inputEl?.closest?.('.surface-composer-card, [data-agy-role="composer"], form') ||
        doc;
      if (!scope?.querySelectorAll) return null;
      const btns = Array.from(scope.querySelectorAll("button"));
      return (
        btns.find((b) => {
          if (b.disabled) return false;
          const tid = String(b.getAttribute?.("data-testid") || "");
          const aria = String(b.getAttribute?.("aria-label") || "");
          const type = String(b.getAttribute?.("type") || "");
          return (
            /send|submit/i.test(tid) ||
            /\b(send|submit)\b/i.test(aria) ||
            type === "submit"
          );
        }) || null
      );
    }

    function insertTextIntoComposer(text, shouldSubmit) {
      const input = findActiveComposerInput();
      if (!input || !text) return false;
      input.focus?.();
      const tag = String(input.tagName || "").toUpperCase();
      if (tag === "TEXTAREA" || tag === "INPUT") {
        const nextVal = input.value ? `${input.value} ${text}` : text;
        const setter =
          win?.HTMLTextAreaElement?.prototype &&
          Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")?.set;
        if (tag === "TEXTAREA" && setter) setter.call(input, nextVal);
        else input.value = nextVal;
      } else if (typeof doc?.execCommand === "function") {
        const ok = doc.execCommand("insertText", false, text);
        if (!ok) input.textContent = input.textContent ? `${input.textContent} ${text}` : text;
      } else {
        input.textContent = input.textContent ? `${input.textContent} ${text}` : text;
      }

      const EventCtor = win?.Event || (typeof Event === "function" ? Event : null);
      if (EventCtor && typeof input.dispatchEvent === "function") {
        input.dispatchEvent(new EventCtor("input", { bubbles: true }));
      }

      if (shouldSubmit) {
        const sendBtn = findSubmitButton(input);
        if (sendBtn && typeof sendBtn.click === "function") {
          sendBtn.click();
        } else {
          const KeyCtor = win?.KeyboardEvent || (typeof KeyboardEvent === "function" ? KeyboardEvent : null);
          if (KeyCtor && typeof input.dispatchEvent === "function") {
            input.dispatchEvent(new KeyCtor("keydown", { key: "Enter", code: "Enter", bubbles: true }));
          }
        }
      }
      return true;
    }

    function triggerStopAgent() {
      if (!doc?.querySelectorAll) return false;
      const scope = doc.querySelector('.surface-composer-card, [data-agy-role="composer"], form') || doc;
      const btns = Array.from(scope.querySelectorAll("button"));
      const stopBtn = btns.find((b) => {
        if (b.disabled || b.closest?.(`[${VOICE_CARD_ATTR}="1"], #${VOICE_PILL_ID}`)) return false;
        const tid = String(b.getAttribute?.("data-testid") || "");
        const aria = String(b.getAttribute?.("aria-label") || "");
        const title = String(b.getAttribute?.("title") || "");
        return /\bstop\b/i.test(`${tid} ${aria} ${title}`);
      });
      if (!stopBtn || typeof stopBtn.click !== "function") return false;
      stopBtn.click();
      return true;
    }

    function collectLatestAssistantText() {
      if (!doc?.querySelectorAll) return "";
      const candidates = Array.from(
        doc.querySelectorAll(
          '[data-message-author-role="assistant"], [data-testid*="assistant"], .prose, article'
        )
      );
      for (let i = candidates.length - 1; i >= 0; i -= 1) {
        const txt = normalizeSpokenText(candidates[i]?.textContent || "");
        if (txt) return txt.slice(0, 500);
      }
      return "";
    }

    function cleanupActiveAudio() {
      if (activeAudioEl) {
        try {
          activeAudioEl.pause?.();
          activeAudioEl.src = "";
        } catch {}
        activeAudioEl = null;
      }
      if (activeAudioUrl && typeof win?.URL?.revokeObjectURL === "function") {
        try { win.URL.revokeObjectURL(activeAudioUrl); } catch {}
        activeAudioUrl = "";
      }
    }

    function speakWithBrowserSynthesis(text, opts = {}) {
      const synth = win?.speechSynthesis;
      const UtterCtor = win?.SpeechSynthesisUtterance;
      if (!synth || !UtterCtor || typeof synth.speak !== "function") {
        return { ok: false, engine: "none", error: "Browser speechSynthesis unavailable" };
      }
      try {
        synth.cancel?.();
        const utter = new UtterCtor(text);
        utter.rate = clampNum(opts.speed !== undefined ? opts.speed : config.ttsSpeed, 0.5, 2.0, 1, false);
        utter.volume = getEffectiveVolume(config.ttsVolume);
        speaking = true;
        paint();
        setLiveFeedback("Speaking via browser speechSynthesis fallback.");
        utter.onend = () => {
          speaking = false;
          paint();
        };
        utter.onerror = () => {
          speaking = false;
          paint();
        };
        synth.speak(utter);
        return { ok: true, engine: "speechSynthesis" };
      } catch (err) {
        speaking = false;
        paint();
        return { ok: false, engine: "speechSynthesis", error: String(err?.message || err) };
      }
    }

    async function speak(text, opts = {}) {
      const cleaned = normalizeSpokenText(text);
      if (!cleaned) return { ok: false };
      const voice = opts.voice || config.ttsVoice;
      const speed = opts.speed !== undefined ? opts.speed : config.ttsSpeed;

      // Try real Kokoro audio synthesis via /_agy/voice/tts when rawFetch + Audio are available.
      if (rawFetch && opts.preferBackendAudio !== false && typeof win?.Audio === "function") {
        try {
          const resp = await rawFetch("/_agy/voice/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: cleaned, voice, speed }),
          });
          if (resp && resp.ok && typeof resp.blob === "function") {
            const blob = await resp.blob();
            if (blob && blob.size > 0 && typeof win?.URL?.createObjectURL === "function") {
              cleanupActiveAudio();
              const url = win.URL.createObjectURL(blob);
              const audio = new win.Audio(url);
              audio.volume = getEffectiveVolume(config.ttsVolume);
              if (config.outputDeviceId && typeof audio.setSinkId === "function") {
                await audio.setSinkId(config.outputDeviceId).catch(() => {});
              }
              activeAudioEl = audio;
              activeAudioUrl = url;
              speaking = true;
              paint();
              setLiveFeedback(`Speaking via Kokoro (${voice}).`);
              audio.onended = () => {
                speaking = false;
                cleanupActiveAudio();
                paint();
              };
              audio.onerror = () => {
                speaking = false;
                cleanupActiveAudio();
                paint();
              };
              await audio.play();
              return { ok: true, engine: "kokoro" };
            }
          }
        } catch {}
      }

      // If requested via companion speak endpoint (e.g. summarize_chat in companion mode), call /_agy/voice/speak.
      const res = await apiFetch("/_agy/voice/speak", {
        method: "POST",
        body: { text: cleaned, voice, speed },
      }).catch(() => ({ ok: false, offline: true }));

      if (res?.offline && win?.speechSynthesis) {
        return speakWithBrowserSynthesis(cleaned, { speed });
      }
      if (!res?.ok && win?.speechSynthesis) {
        return speakWithBrowserSynthesis(cleaned, { speed });
      }
      return res;
    }

    async function stopTts() {
      speaking = false;
      cleanupActiveAudio();
      try { win?.speechSynthesis?.cancel?.(); } catch {}
      try {
        await apiFetch("/_agy/voice/stop-tts", { method: "POST", body: {} });
      } catch {}
      paint();
    }

    async function summarizeChatAndSpeak() {
      const summarySource = collectLatestAssistantText();
      if (!summarySource) {
        showFlash("Nothing to summarize", 1800);
        return false;
      }
      const summary = summarySource.length > 320 ? `${summarySource.slice(0, 317)}...` : summarySource;
      showFlash("Summarizing chat", 1600);
      if (config.ttsEnabled === false) return true;
      await speak(summary);
      return true;
    }

    function stopBrowserListening() {
      if (activeSpeechRec) {
        try { activeSpeechRec.stop?.(); } catch {}
        activeSpeechRec = null;
      }
      browserListening = false;
      paint();
    }

    function startBrowserListening() {
      const RecCtor = win?.SpeechRecognition || win?.webkitSpeechRecognition;
      if (!RecCtor) {
        setLiveFeedback("Companion offline and browser SpeechRecognition is unavailable.");
        return false;
      }
      stopBrowserListening();
      try {
        const rec = new RecCtor();
        rec.continuous = true;
        rec.interimResults = false;
        rec.lang = "en-US";
        rec.onresult = (ev) => {
          const idx = ev?.resultIndex || 0;
          const result = ev?.results?.[idx];
          const transcript = result?.[0]?.transcript || "";
          if (transcript) {
            setLiveFeedback(`Heard: "${transcript}"`);
            void handleVoiceEvent({ type: "transcript", text: transcript, ts: getNow() });
          }
        };
        rec.onerror = (ev) => {
          setLiveFeedback(`Speech recognition error: ${ev?.error || "unknown"}`);
          browserListening = false;
          paint();
        };
        rec.onend = () => {
          browserListening = false;
          activeSpeechRec = null;
          paint();
        };
        activeSpeechRec = rec;
        browserListening = true;
        rec.start();
        playChime("start");
        setLiveFeedback("Listening via browser SpeechRecognition fallback.");
        paint();
        return true;
      } catch (err) {
        browserListening = false;
        activeSpeechRec = null;
        setLiveFeedback(`Could not start SpeechRecognition: ${err?.message || err}`);
        paint();
        return false;
      }
    }

    function stopMicTest() {
      micTesting = false;
      micLevel = 0;
      if (micMeterRaf && typeof win?.cancelAnimationFrame === "function") {
        win.cancelAnimationFrame(micMeterRaf);
        micMeterRaf = null;
      }
      if (micStream && typeof micStream.getTracks === "function") {
        for (const t of micStream.getTracks()) {
          try { t.stop(); } catch {}
        }
        micStream = null;
      }
      micAnalyser = null;
      micGainNode = null;
      paint();
    }

    async function startMicTest() {
      const md = win?.navigator?.mediaDevices;
      if (!md || typeof md.getUserMedia !== "function") {
        setLiveFeedback("Microphone API (getUserMedia) unavailable in this environment.");
        return false;
      }
      stopMicTest();
      try {
        const audioConstraints = config.inputDeviceId
          ? { deviceId: { exact: config.inputDeviceId } }
          : true;
        const stream = await md.getUserMedia({ audio: audioConstraints });
        micStream = stream;
        const ctx = ensureAudioContext();
        if (!ctx || typeof ctx.createMediaStreamSource !== "function") {
          setLiveFeedback("AudioContext unavailable for mic level meter.");
          micTesting = true;
          paint();
          return true;
        }
        const src = ctx.createMediaStreamSource(stream);
        const gain = ctx.createGain();
        gain.gain.value = config.masterMuted ? 0 : clampNum(config.micGain, 0, 200, 100, false) / 100;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(gain);
        gain.connect(analyser);
        micGainNode = gain;
        micAnalyser = analyser;
        micTesting = true;
        setLiveFeedback("Mic test active. Speak to verify input level.");
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (!micTesting || !micAnalyser) return;
          micAnalyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i += 1) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / buf.length);
          micLevel = Math.min(100, Math.round(rms * 240));
          if (meterFillEl && meterFillEl.style) {
            meterFillEl.style.width = `${micLevel}%`;
          }
          if (typeof win?.requestAnimationFrame === "function") {
            micMeterRaf = win.requestAnimationFrame(tick);
          }
        };
        tick();
        paint();
        return true;
      } catch (err) {
        stopMicTest();
        setLiveFeedback(`Mic test failed: ${err?.message || err}`);
        return false;
      }
    }

    async function refreshAudioDevices(selectIn, selectOut) {
      const md = win?.navigator?.mediaDevices;
      if (!md || typeof md.enumerateDevices !== "function") return audioDevices;
      try {
        const list = await md.enumerateDevices();
        const inputs = [];
        const outputs = [];
        for (const d of list || []) {
          if (!d) continue;
          if (d.kind === "audioinput") {
            inputs.push({ id: d.deviceId || "", label: d.label || `Microphone ${inputs.length + 1}` });
          } else if (d.kind === "audiooutput") {
            outputs.push({ id: d.deviceId || "", label: d.label || `Speaker ${outputs.length + 1}` });
          }
        }
        audioDevices = { inputs, outputs };
        const populate = (sel, items, selectedVal, defaultLabel) => {
          if (!sel) return;
          while (sel.children && sel.children.length > 0) {
            const ch = sel.children[0];
            if (typeof ch.remove === "function") ch.remove();
            else sel.children.shift();
          }
          const defOpt = doc.createElement("option");
          defOpt.value = "";
          defOpt.textContent = defaultLabel;
          if (!selectedVal) defOpt.selected = true;
          sel.appendChild(defOpt);
          for (const item of items) {
            const opt = doc.createElement("option");
            opt.value = item.id;
            opt.textContent = item.label;
            if (item.id === selectedVal) opt.selected = true;
            sel.appendChild(opt);
          }
        };
        populate(selectIn, inputs, config.inputDeviceId, "Default microphone");
        populate(selectOut, outputs, config.outputDeviceId, "Default output");
      } catch {}
      return audioDevices;
    }

    async function controlDictation(action) {
      if (busy) return null;
      busy = true;
      stateMutationSeq += 1;
      paint();
      try {
        if (action === "start") {
          void stopTts();
        } else if (action === "stop" || action === "cancel") {
          stopBrowserListening();
        }
        const convId = String(getConversationId() || "");
        const res = await apiFetch("/_agy/voice/dictation", {
          method: "POST",
          body: convId ? { action, conversationId: convId } : { action },
        });
        if (res?.offline && action === "start") {
          const started = startBrowserListening();
          recording = started;
          if (started && config.cueEnabled === true && !config.masterMuted && Number(config.chimeVolume) > 0) {
            playChime("start");
          }
          showFlash(started ? "Listening" : "Companion offline", 1600);
          return { ...res, fallback: started ? "speechRecognition" : "none", recording: started };
        }
        if (typeof res?.recording === "boolean") {
          recording = res.recording;
        } else if (action === "start") {
          recording = true;
        } else if (action === "stop" || action === "cancel") {
          recording = false;
        }
        if (config.cueEnabled === true && !config.masterMuted && Number(config.chimeVolume) > 0) {
          if (action === "start" && recording) playChime("start");
          else if (action === "stop" || action === "cancel") playChime("stop");
        }
        showFlash(
          action === "start" ? "Listening" : action === "cancel" ? "Cancelled" : "Finishing",
          1200
        );
        return res;
      } catch (err) {
        if (action === "start" && (win?.SpeechRecognition || win?.webkitSpeechRecognition)) {
          const started = startBrowserListening();
          recording = started;
          return { ok: started, fallback: "speechRecognition", recording: started };
        }
        showFlash(String(err?.message || err || "Voice error"), 3500);
        return null;
      } finally {
        busy = false;
        paint();
      }
    }

    async function updateConfig(patch) {
      stateMutationSeq += 1;
      const res = await apiFetch("/_agy/voice/config", {
        method: "POST",
        body: patch && typeof patch === "object" ? patch : {},
      });
      stateMutationSeq += 1;
      if (res?.config && typeof res.config === "object") {
        config = sanitizeVoiceConfig(res.config, config);
      } else {
        config = sanitizeVoiceConfig(patch, config);
      }
      syncAudioMixerGains();
      paint();
      return config;
    }

    async function refreshStatus() {
      if (!isActive() || doc?.hidden) return null;
      const seqAtStart = stateMutationSeq;
      try {
        const res = await apiFetch("/_agy/voice/status");
        status = res && typeof res === "object" ? res : null;
        if (seqAtStart === stateMutationSeq) {
          if (!busy && typeof res?.recording === "boolean") recording = res.recording;
          if (res?.config && typeof res.config === "object") {
            config = sanitizeVoiceConfig(res.config, config);
            syncAudioMixerGains();
          }
        }
      } catch (err) {
        status = { ok: false, error: String(err?.message || err) };
      }
      paint();
      return status;
    }

    async function handleVoiceEvent(ev) {
      if (!ev || typeof ev !== "object") return { handled: false };
      const type = String(ev.type || "").toLowerCase();
      if (type === "transcript" || type === "command") {
        // Drop historical pre-mount or expired voice events so reloads never replay stale prompts.
        const evTs = parseEventTimestampMs(ev);
        if (evTs !== null) {
          const now = getNow();
          if (evTs < mountedAtMs - PRE_MOUNT_GRACE_MS || now - evTs > STALE_EVENT_TTL_MS) {
            return { handled: false, ignored: true, reason: "stale" };
          }
        }
        const cmd = classifyVoiceCommand(ev.text || ev.transcript || "", config.stopPhrase, config);
        if (cmd.kind === "empty") return { handled: false, kind: "empty" };
        if (cmd.kind === "cancel") {
          await controlDictation("cancel");
          return { handled: true, kind: "cancel" };
        }
        if (cmd.kind === "stop_agent") {
          const stopped = triggerStopAgent();
          showFlash(stopped ? "Stopped agent" : "No active run to stop", 1600);
          return { handled: true, kind: "stop_agent", stopped };
        }
        if (cmd.kind === "summarize_chat") {
          const spoke = await summarizeChatAndSpeak();
          return { handled: true, kind: "summarize_chat", spoke };
        }
        const effectiveAction = ev.action || cmd.action;
        const shouldSubmit =
          effectiveAction === "send" || (effectiveAction !== "draft" && config.wakeAction === "send");
        const inserted = insertTextIntoComposer(cmd.text, shouldSubmit);
        showFlash(shouldSubmit ? "Sent voice prompt" : "Drafted voice prompt", 1500);
        return { handled: true, kind: "prompt", inserted, submitted: shouldSubmit };
      }
      if (type === "dictation" && typeof ev.recording === "boolean") {
        recording = ev.recording;
        paint();
        return { handled: true, kind: "dictation" };
      }
      return { handled: false, kind: type };
    }

    async function pollEvents() {
      if (!isActive() || doc?.hidden || config.enabled === false) return;
      if (typeof doc?.hasFocus === "function" && !doc.hasFocus()) return;
      try {
        const convId = String(getConversationId() || "");
        const isPrime = !cursorPrimed;
        const qs = new URLSearchParams();
        qs.set("since", String(cursor));
        if (isPrime) qs.set("prime", "1");
        if (convId) qs.set("conversationId", convId);
        const res = await apiFetch(`/_agy/voice/events?${qs.toString()}`);
        const events = Array.isArray(res?.events) ? res.events : [];
        const replyCursor = Number.isFinite(Number(res?.cursor)) ? Number(res.cursor) : cursor;
        let maxEventId = cursor;
        for (const ev of events) {
          const evId = Number(ev?.id);
          if (Number.isFinite(evId) && evId > maxEventId) maxEventId = evId;
        }
        const nextCursor = Math.max(cursor, replyCursor, maxEventId);

        if (isPrime) {
          // Wait for a healthy companion response before marking primed so offline startup does not replay later.
          if (res?.error) return;
          const prevCursor = cursor;
          cursor = nextCursor;
          cursorPrimed = true;
          if (cursor > prevCursor) {
            await apiFetch("/_agy/voice/events/ack", { method: "POST", body: { cursor } }).catch(() => {});
          }
          return;
        }

        let lastAckId = null;
        for (const ev of events) {
          await handleVoiceEvent(ev);
          if (ev?.id !== undefined) lastAckId = ev.id;
        }
        if (events.length > 0 || nextCursor > cursor) {
          cursor = Math.max(cursor, nextCursor);
          const ackBody = { cursor };
          if (lastAckId !== null) ackBody.id = lastAckId;
          await apiFetch("/_agy/voice/events/ack", { method: "POST", body: ackBody }).catch(() => {});
        }
      } catch {}
    }

    function onCaptureActivate(ev) {
      if (!isActive() || config.enabled === false) return;
      const btn = findVoiceMicButton(ev?.target);
      if (!btn) return;
      swallow(ev);

      let trigger = ev.type === "pointerdown";
      if (ev.type === "mousedown" && typeof win?.PointerEvent === "undefined") trigger = true;
      if (ev.type === "keydown" && (ev.key === "Enter" || ev.key === " ")) trigger = true;
      if (!trigger) return;

      const now = getNow();
      if (now - lastActivation < 350) return;
      lastActivation = now;
      void controlDictation(recording || browserListening ? "stop" : "start");
    }

    function onCaptureKeyDown(ev) {
      if (!isActive() || config.enabled === false) return;
      if ((recording || browserListening) && ev?.key === "Escape") {
        swallow(ev);
        void controlDictation("cancel");
      }
    }

    function buildSettingsCard() {
      if (!doc?.createElement) return null;
      const card = doc.createElement("div");
      card.className = "agy-card agy-voice-card";
      card.setAttribute(VOICE_CARD_ATTR, "1");

      const header = doc.createElement("div");
      header.className = "agy-voice-card-header";
      const title = doc.createElement("div");
      title.className = "agy-voice-card-title";
      title.textContent = "Hey Agent (Local Voice)";
      const subtitle = doc.createElement("div");
      subtitle.className = "agy-voice-card-sub";
      subtitle.textContent =
        "Wake-word dictation, custom voice commands, Kokoro/browser TTS talk-back, and audio mixer.";
      header.appendChild(title);
      header.appendChild(subtitle);
      card.appendChild(header);

      const statusEl = doc.createElement("div");
      statusEl.className = "agy-voice-status";
      statusEl.textContent = formatStatusSummary();
      card.appendChild(statusEl);
      statusNodeEl = statusEl;

      const grid = doc.createElement("div");
      grid.className = "agy-voice-controls";

      const addToggle = (parent, key, label) => {
        const row = doc.createElement("label");
        row.className = "agy-voice-control-row";
        const span = doc.createElement("span");
        span.className = "agy-voice-control-label";
        span.textContent = label;
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "agy-voice-checkbox";
        input.setAttribute("data-slot", "checkbox");
        input.setAttribute("aria-label", label);
        input.checked = Boolean(config[key]);
        input.setAttribute("data-voice-key", key);
        input.addEventListener("change", () => {
          void updateConfig({ [key]: Boolean(input.checked) });
        });
        row.appendChild(span);
        row.appendChild(input);
        parent.appendChild(row);
        return input;
      };

      const addText = (parent, key, label, placeholder = "") => {
        const row = doc.createElement("label");
        row.className = "agy-voice-control-row";
        const span = doc.createElement("span");
        span.className = "agy-voice-control-label";
        span.textContent = label;
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "agy-voice-input";
        if (placeholder) input.placeholder = placeholder;
        input.value = String(config[key] ?? "");
        input.setAttribute("data-voice-key", key);
        input.addEventListener("change", () => {
          void updateConfig({ [key]: input.value.trim() });
        });
        row.appendChild(span);
        row.appendChild(input);
        parent.appendChild(row);
        return input;
      };

      const addNumber = (parent, key, label, min, max, step = "1") => {
        const row = doc.createElement("label");
        row.className = "agy-voice-control-row";
        const span = doc.createElement("span");
        span.className = "agy-voice-control-label";
        span.textContent = label;
        const input = doc.createElement("input");
        input.type = "number";
        input.className = "agy-voice-input";
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.value = String(config[key] ?? "");
        input.setAttribute("data-voice-key", key);
        input.addEventListener("change", () => {
          const val = Number(input.value);
          if (Number.isFinite(val)) void updateConfig({ [key]: val });
        });
        row.appendChild(span);
        row.appendChild(input);
        parent.appendChild(row);
        return input;
      };

      const addSelect = (parent, key, label, opts) => {
        const row = doc.createElement("label");
        row.className = "agy-voice-control-row";
        const span = doc.createElement("span");
        span.className = "agy-voice-control-label";
        span.textContent = label;
        const select = doc.createElement("select");
        select.className = "agy-voice-input";
        select.setAttribute("data-voice-key", key);
        for (const opt of opts) {
          const o = doc.createElement("option");
          o.value = opt.value;
          o.textContent = opt.label;
          if (String(config[key]) === opt.value) o.selected = true;
          select.appendChild(o);
        }
        select.addEventListener("change", () => {
          void updateConfig({ [key]: select.value });
        });
        row.appendChild(span);
        row.appendChild(select);
        parent.appendChild(row);
        return select;
      };

      const addSlider = (parent, key, label, min, max, step, formatVal) => {
        const row = doc.createElement("label");
        row.className = "agy-voice-control-row";
        const span = doc.createElement("span");
        span.className = "agy-voice-control-label";
        span.textContent = label;
        const wrap = doc.createElement("div");
        wrap.className = "agy-voice-slider-wrap";
        const slider = doc.createElement("input");
        slider.type = "range";
        slider.className = "agy-voice-slider";
        slider.min = String(min);
        slider.max = String(max);
        slider.step = String(step);
        slider.value = String(config[key] ?? min);
        slider.setAttribute("data-voice-key", key);
        slider.setAttribute("aria-label", label);
        const readout = doc.createElement("span");
        readout.className = "agy-voice-slider-val";
        readout.textContent = formatVal(Number(slider.value));
        slider.addEventListener("input", () => {
          const v = Number(slider.value);
          readout.textContent = formatVal(v);
          if (key === "ttsVolume" || key === "micGain" || key === "chimeVolume") {
            config[key] = v;
            syncAudioMixerGains();
          }
        });
        slider.addEventListener("change", () => {
          const v = Number(slider.value);
          if (Number.isFinite(v)) void updateConfig({ [key]: v });
        });
        wrap.appendChild(slider);
        wrap.appendChild(readout);
        row.appendChild(span);
        row.appendChild(wrap);
        parent.appendChild(row);
        return slider;
      };

      addToggle(grid, "enabled", "Enable Hey Agent");
      addToggle(grid, "wakeEnabled", "Listen for wake phrase");
      addSelect(grid, "wakeAction", "After a voice command", [
        { value: "send", label: "Send to active chat" },
        { value: "draft", label: "Draft in composer" },
      ]);
      addToggle(grid, "autoSpeak", "Auto-speak agent replies");
      addSelect(grid, "ttsVoice", "Voice", KOKORO_VOICES);
      addToggle(grid, "masterMuted", "Master Mute");
      card.appendChild(grid);

      const advDetails = doc.createElement("details");
      advDetails.className = "agy-voice-advanced";
      const advSummary = doc.createElement("summary");
      advSummary.className = "agy-voice-advanced-summary";
      advSummary.textContent = "Advanced voice settings (phrases, aliases, mixer, ports)";
      advDetails.appendChild(advSummary);
      const advGrid = doc.createElement("div");
      advGrid.className = "agy-voice-controls";
      addSlider(advGrid, "wakeSensitivity", "Wake sensitivity", 0.1, 1.0, 0.05, (v) => v.toFixed(2));
      addText(advGrid, "stopPhrase", "Spoken stop phrase");
      addToggle(advGrid, "ttsEnabled", "Local spoken summaries");
      addSlider(advGrid, "ttsSpeed", "TTS speed", 0.5, 2.0, 0.05, (v) => `${v.toFixed(2)}x`);
      addToggle(advGrid, "emotionEnabled", "Acoustic delivery context");
      addToggle(advGrid, "cueEnabled", "Start and accepted sounds");
      addToggle(advGrid, "continuousJournal", "Continuous audio journal");
      addNumber(advGrid, "retentionDays", "Audio retention (days)", 0, 3650, "1");
      addNumber(advGrid, "companionPort", "Companion port", 1024, 65535, "1");
      addText(advGrid, "computeUrl", "Compute server URL", "http://127.0.0.1:18765");
      advDetails.appendChild(advGrid);

      // Section: Live Talk-Back & Listening Controls
      const liveSection = doc.createElement("div");
      liveSection.className = "agy-voice-section";
      liveSection.setAttribute("data-voice-section", "live-controls");
      const liveTitle = doc.createElement("div");
      liveTitle.className = "agy-voice-section-title";
      liveTitle.textContent = "Talk-Back (TTS) & Live Listening";
      liveSection.appendChild(liveTitle);

      const actionBar = doc.createElement("div");
      actionBar.className = "agy-voice-action-bar";

      const testVoiceBtn = doc.createElement("button");
      testVoiceBtn.type = "button";
      testVoiceBtn.className = "agy-voice-btn";
      testVoiceBtn.setAttribute("data-voice-action", "test-voice");
      testVoiceBtn.textContent = "Test Voice";
      testVoiceBtn.addEventListener("click", () => {
        setLiveFeedback("Testing voice output...");
        void speak("Hey master, voice talk-back is ready.", {
          voice: config.ttsVoice,
          speed: config.ttsSpeed,
        });
      });

      const stopSpeakBtn = doc.createElement("button");
      stopSpeakBtn.type = "button";
      stopSpeakBtn.className = "agy-voice-btn";
      stopSpeakBtn.setAttribute("data-voice-action", "stop-tts");
      stopSpeakBtn.textContent = "Stop Speaking";
      stopSpeakBtn.addEventListener("click", () => {
        setLiveFeedback("Speech stopped.");
        void stopTts();
      });

      const listenBtn = doc.createElement("button");
      listenBtn.type = "button";
      listenBtn.className = "agy-voice-btn";
      listenBtn.setAttribute("data-voice-action", "toggle-listen");
      listenBtn.textContent = recording || browserListening ? "Stop Listening" : "Start Listening";
      listenBtn.addEventListener("click", () => {
        void controlDictation(recording || browserListening ? "stop" : "start");
      });
      listenBtnEl = listenBtn;

      const micTestBtn = doc.createElement("button");
      micTestBtn.type = "button";
      micTestBtn.className = "agy-voice-btn";
      micTestBtn.setAttribute("data-voice-action", "test-mic");
      micTestBtn.textContent = micTesting ? "Stop Mic Test" : "Test Mic";
      micTestBtn.addEventListener("click", () => {
        if (micTesting) stopMicTest();
        else void startMicTest();
      });
      micTestBtnEl = micTestBtn;

      actionBar.appendChild(testVoiceBtn);
      actionBar.appendChild(stopSpeakBtn);
      actionBar.appendChild(listenBtn);
      actionBar.appendChild(micTestBtn);
      liveSection.appendChild(actionBar);

      const meter = doc.createElement("div");
      meter.className = "agy-voice-meter";
      meter.setAttribute("data-voice-meter", "1");
      const meterFill = doc.createElement("div");
      meterFill.className = "agy-voice-meter-fill";
      meterFill.style.width = `${micLevel}%`;
      meter.appendChild(meterFill);
      meterFillEl = meterFill;
      liveSection.appendChild(meter);

      const fb = doc.createElement("div");
      fb.className = "agy-voice-feedback";
      fb.setAttribute("data-voice-feedback", "1");
      fb.textContent = "";
      liveFeedbackEl = fb;
      liveSection.appendChild(fb);
      card.appendChild(liveSection);

      // Section: Custom Wake Phrases
      const wakeSection = doc.createElement("div");
      wakeSection.className = "agy-voice-section";
      wakeSection.setAttribute("data-voice-section", "wake-phrases");
      const wakeTitle = doc.createElement("div");
      wakeTitle.className = "agy-voice-section-title";
      wakeTitle.textContent = "Custom Wake Phrases";
      wakeSection.appendChild(wakeTitle);

      const wakeList = doc.createElement("div");
      wakeList.className = "agy-voice-list";
      const renderWakeList = () => {
        while (wakeList.children && wakeList.children.length > 0) {
          const ch = wakeList.children[0];
          if (typeof ch.remove === "function") ch.remove();
          else wakeList.children.shift();
        }
        const phrases = Array.isArray(config.wakePhrases) && config.wakePhrases.length
          ? config.wakePhrases
          : [config.wakePhrase || "hey agent"];
        phrases.forEach((phrase, idx) => {
          const row = doc.createElement("div");
          row.className = "agy-voice-list-row";
          const inp = doc.createElement("input");
          inp.type = "text";
          inp.className = "agy-voice-input agy-voice-input-wide";
          inp.value = phrase;
          inp.setAttribute("aria-label", `Wake phrase ${idx + 1}`);
          inp.addEventListener("change", () => {
            const nextVal = inp.value.trim();
            if (!nextVal) return;
            const nextList = phrases.map((p, i) => (i === idx ? nextVal : p));
            void updateConfig({ wakePhrases: nextList, wakePhrase: nextList[0] }).then(renderWakeList);
          });
          const rmBtn = doc.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "agy-voice-btn agy-voice-btn-sm";
          rmBtn.textContent = "Remove";
          rmBtn.disabled = phrases.length <= 1;
          rmBtn.addEventListener("click", () => {
            if (phrases.length <= 1) return;
            const nextList = phrases.filter((_, i) => i !== idx);
            void updateConfig({ wakePhrases: nextList, wakePhrase: nextList[0] }).then(renderWakeList);
          });
          row.appendChild(inp);
          row.appendChild(rmBtn);
          wakeList.appendChild(row);
        });
      };
      renderWakeList();
      wakeSection.appendChild(wakeList);

      const wakeAddRow = doc.createElement("div");
      wakeAddRow.className = "agy-voice-inline-add";
      const wakeNewInp = doc.createElement("input");
      wakeNewInp.type = "text";
      wakeNewInp.className = "agy-voice-input agy-voice-input-wide";
      wakeNewInp.placeholder = "Add wake phrase (e.g. yo mainframe)";
      wakeNewInp.setAttribute("data-voice-add", "wake-phrase");
      const wakeAddBtn = doc.createElement("button");
      wakeAddBtn.type = "button";
      wakeAddBtn.className = "agy-voice-btn";
      wakeAddBtn.textContent = "Add Phrase";
      wakeAddBtn.addEventListener("click", () => {
        const val = wakeNewInp.value.trim();
        if (!val) return;
        const curList = Array.isArray(config.wakePhrases) && config.wakePhrases.length
          ? config.wakePhrases
          : [config.wakePhrase || "hey agent"];
        const nextList = normalizeWakePhrases([...curList, val], curList[0]);
        wakeNewInp.value = "";
        void updateConfig({ wakePhrases: nextList, wakePhrase: nextList[0] }).then(renderWakeList);
      });
      wakeAddRow.appendChild(wakeNewInp);
      wakeAddRow.appendChild(wakeAddBtn);
      wakeSection.appendChild(wakeAddRow);
      advDetails.appendChild(wakeSection);

      // Section: Custom Voice Commands / Aliases
      const aliasSection = doc.createElement("div");
      aliasSection.className = "agy-voice-section";
      aliasSection.setAttribute("data-voice-section", "aliases");
      const aliasTitle = doc.createElement("div");
      aliasTitle.className = "agy-voice-section-title";
      aliasTitle.textContent = "Custom Voice Commands & Aliases";
      aliasSection.appendChild(aliasTitle);

      const aliasList = doc.createElement("div");
      aliasList.className = "agy-voice-list";
      const renderAliasList = () => {
        while (aliasList.children && aliasList.children.length > 0) {
          const ch = aliasList.children[0];
          if (typeof ch.remove === "function") ch.remove();
          else aliasList.children.shift();
        }
        const aliases = Array.isArray(config.voiceAliases) ? config.voiceAliases : [];
        aliases.forEach((alias, idx) => {
          const row = doc.createElement("div");
          row.className = "agy-voice-list-row";
          const pInp = doc.createElement("input");
          pInp.type = "text";
          pInp.className = "agy-voice-input";
          pInp.value = alias.phrase;
          pInp.placeholder = "Spoken phrase";
          const aSel = doc.createElement("select");
          aSel.className = "agy-voice-input";
          for (const opt of ALIAS_ACTIONS) {
            const o = doc.createElement("option");
            o.value = opt.value;
            o.textContent = opt.label;
            if (alias.action === opt.value) o.selected = true;
            aSel.appendChild(o);
          }
          const vInp = doc.createElement("input");
          vInp.type = "text";
          vInp.className = "agy-voice-input agy-voice-input-wide";
          vInp.value = alias.value || "";
          vInp.placeholder = "Prompt / value (optional)";
          const commit = () => {
            const nextList = aliases.map((it, i) =>
              i === idx ? { phrase: pInp.value.trim(), action: aSel.value, value: vInp.value.trim() } : it
            ).filter((it) => it.phrase);
            void updateConfig({ voiceAliases: nextList }).then(renderAliasList);
          };
          pInp.addEventListener("change", commit);
          aSel.addEventListener("change", commit);
          vInp.addEventListener("change", commit);
          const rmBtn = doc.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "agy-voice-btn agy-voice-btn-sm";
          rmBtn.textContent = "Remove";
          rmBtn.addEventListener("click", () => {
            const nextList = aliases.filter((_, i) => i !== idx);
            void updateConfig({ voiceAliases: nextList }).then(renderAliasList);
          });
          row.appendChild(pInp);
          row.appendChild(aSel);
          row.appendChild(vInp);
          row.appendChild(rmBtn);
          aliasList.appendChild(row);
        });
      };
      renderAliasList();
      aliasSection.appendChild(aliasList);

      const aliasAddRow = doc.createElement("div");
      aliasAddRow.className = "agy-voice-inline-add";
      const aliasPhraseInp = doc.createElement("input");
      aliasPhraseInp.type = "text";
      aliasPhraseInp.className = "agy-voice-input";
      aliasPhraseInp.placeholder = "Phrase (e.g. run checks)";
      aliasPhraseInp.setAttribute("data-voice-add", "alias-phrase");
      const aliasActionSel = doc.createElement("select");
      aliasActionSel.className = "agy-voice-input";
      for (const opt of ALIAS_ACTIONS) {
        const o = doc.createElement("option");
        o.value = opt.value;
        o.textContent = opt.label;
        aliasActionSel.appendChild(o);
      }
      const aliasValInp = doc.createElement("input");
      aliasValInp.type = "text";
      aliasValInp.className = "agy-voice-input agy-voice-input-wide";
      aliasValInp.placeholder = "Prompt text (optional)";
      aliasValInp.setAttribute("data-voice-add", "alias-value");
      const aliasAddBtn = doc.createElement("button");
      aliasAddBtn.type = "button";
      aliasAddBtn.className = "agy-voice-btn";
      aliasAddBtn.textContent = "Add Alias";
      aliasAddBtn.addEventListener("click", () => {
        const phrase = aliasPhraseInp.value.trim();
        if (!phrase) return;
        const nextList = normalizeVoiceAliases([
          ...(Array.isArray(config.voiceAliases) ? config.voiceAliases : []),
          { phrase, action: aliasActionSel.value, value: aliasValInp.value.trim() },
        ]);
        aliasPhraseInp.value = "";
        aliasValInp.value = "";
        void updateConfig({ voiceAliases: nextList }).then(renderAliasList);
      });
      aliasAddRow.appendChild(aliasPhraseInp);
      aliasAddRow.appendChild(aliasActionSel);
      aliasAddRow.appendChild(aliasValInp);
      aliasAddRow.appendChild(aliasAddBtn);
      aliasSection.appendChild(aliasAddRow);
      advDetails.appendChild(aliasSection);

      // Section: Audio Devices (top-level) & Volume Sliders (advanced)
      const mixerSection = doc.createElement("div");
      mixerSection.className = "agy-voice-section";
      mixerSection.setAttribute("data-voice-section", "mixer");
      const mixerTitle = doc.createElement("div");
      mixerTitle.className = "agy-voice-section-title";
      mixerTitle.textContent = "Audio Devices";
      mixerSection.appendChild(mixerTitle);

      const mixerGrid = doc.createElement("div");
      mixerGrid.className = "agy-voice-controls";
      const inputDevSel = addSelect(mixerGrid, "inputDeviceId", "Input device", [
        { value: "", label: "Default microphone" },
      ]);
      const outputDevSel = addSelect(mixerGrid, "outputDeviceId", "Output device", [
        { value: "", label: "Default output" },
      ]);
      const refreshDevBtn = doc.createElement("button");
      refreshDevBtn.type = "button";
      refreshDevBtn.className = "agy-voice-btn agy-voice-btn-sm";
      refreshDevBtn.textContent = "Refresh Audio Devices";
      refreshDevBtn.addEventListener("click", () => {
        void refreshAudioDevices(inputDevSel, outputDevSel);
      });
      mixerGrid.appendChild(refreshDevBtn);
      mixerSection.appendChild(mixerGrid);
      card.appendChild(mixerSection);

      const volumeGrid = doc.createElement("div");
      volumeGrid.className = "agy-voice-controls";
      addSlider(volumeGrid, "ttsVolume", "Agent TTS volume", 0, 100, 1, (v) => `${Math.round(v)}%`);
      addSlider(volumeGrid, "micGain", "Mic input gain", 0, 200, 5, (v) => `${Math.round(v)}%`);
      addSlider(volumeGrid, "chimeVolume", "Chime / SFX volume", 0, 100, 1, (v) => `${Math.round(v)}%`);
      advDetails.appendChild(volumeGrid);
      card.appendChild(advDetails);

      void refreshAudioDevices(inputDevSel, outputDevSel);
      return card;
    }

    function onWindowFocusOrVisible() {
      if (!isActive() || doc?.hidden || config.enabled === false) return;
      if (typeof doc?.hasFocus === "function" && !doc.hasFocus()) return;
      if (!cursorPrimed) {
        void pollEvents();
      }
    }

    function bindListeners() {
      if (listenersBound || !win?.addEventListener) return;
      listenersBound = true;
      for (const type of ACTIVATION_EVENTS) {
        win.addEventListener(type, onCaptureActivate, true);
      }
      win.addEventListener("keydown", onCaptureKeyDown, true);
      win.addEventListener("focus", onWindowFocusOrVisible);
      if (doc?.addEventListener) {
        doc.addEventListener("visibilitychange", onWindowFocusOrVisible);
      }
    }

    function startTimers() {
      if (!statusTimer && typeof setInterval === "function") {
        statusTimer = setInterval(() => { void refreshStatus(); }, statusPollMs);
      }
      if (!eventsTimer && typeof setInterval === "function") {
        eventsTimer = setInterval(() => { void pollEvents(); }, eventsPollMs);
      }
    }

    function init() {
      disposed = false;
      bindListeners();
      startTimers();
      paint();
      void refreshStatus();
      if (!cursorPrimed) {
        void pollEvents();
      }
    }

    function destroy() {
      disposed = true;
      stopMicTest();
      stopBrowserListening();
      cleanupActiveAudio();
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
      if (eventsTimer) { clearInterval(eventsTimer); eventsTimer = null; }
      if (listenersBound && win?.removeEventListener) {
        for (const type of ACTIVATION_EVENTS) {
          win.removeEventListener(type, onCaptureActivate, true);
        }
        win.removeEventListener("keydown", onCaptureKeyDown, true);
        win.removeEventListener("focus", onWindowFocusOrVisible);
        if (doc?.removeEventListener) {
          doc.removeEventListener("visibilitychange", onWindowFocusOrVisible);
        }
        listenersBound = false;
      }
      removeStalePill();
      doc?.documentElement?.removeAttribute?.(VOICE_ATTR);
    }

    return {
      init,
      destroy,
      cleanup: destroy,
      paint,
      refreshStatus,
      pollEvents,
      controlDictation,
      updateConfig,
      handleVoiceEvent,
      insertTextIntoComposer,
      triggerStopAgent,
      summarizeChatAndSpeak,
      speak,
      stopTts,
      playChime,
      startMicTest,
      stopMicTest,
      refreshAudioDevices,
      buildSettingsCard,
      getState: () => ({
        config: { ...config },
        status,
        recording,
        browserListening,
        speaking,
        micTesting,
        micLevel,
        busy,
        cursor,
        cursorPrimed,
        mountedAtMs,
      }),
    };
  }

  const api = {
    DEFAULT_VOICE_CONFIG,
    KOKORO_VOICES,
    ALIAS_ACTIONS,
    VOICE_ATTR,
    VOICE_PILL_ID,
    VOICE_CARD_ATTR,
    VOICE_MIC_LABEL_RE,
    sanitizeVoiceConfig,
    classifyVoiceCommand,
    isVoiceMicButton,
    findVoiceMicButton,
    createVoiceAgentUi,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.__agyVoiceAgentUi = api;
  }
  if (typeof window !== "undefined") {
    window.__agyVoiceAgentUi = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
