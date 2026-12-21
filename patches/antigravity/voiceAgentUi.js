/* antigravity :: voiceAgentUi.js
 *
 * Renderer UI for the "Hey Agent" local voice mod.
 * Intercepts Antigravity's composer microphone button in capture phase so the
 * local companion handles dictation, wake commands, and Kokoro TTS through
 * accountProxy.js (/_agy/voice/*).
 */
(() => {
  "use strict";

  const DEFAULT_VOICE_CONFIG = Object.freeze({
    enabled: true,
    wakeEnabled: true,
    wakeAction: "send",
    continuousJournal: false,
    emotionEnabled: true,
    cueEnabled: true,
    ttsEnabled: true,
    ttsVoice: "af_heart",
    ttsSpeed: 1,
    retentionDays: 30,
    wakePhrase: "hey agent",
    stopPhrase: "green apple",
    companionPort: 18764,
  });

  const VOICE_ATTR = "data-agy-voice";
  const VOICE_PILL_ID = "agy-voice-agent-pill";
  const VOICE_CARD_ATTR = "data-agy-voice-card";
  const VOICE_MIC_LABEL_RE = /\b(dictat|voice|mic(?:rophone)?|record|speech)\b/i;
  const STOP_AGENT_RE = /\b(?:stop|cancel|halt)\s+(?:the\s+)?agent\b/i;
  const SUMMARIZE_CHAT_RE = /\b(?:summariz(?:e|ing)\s+(?:this\s+)?chat|summary\s+of\s+(?:this\s+)?chat)\b/i;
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

  function sanitizeVoiceConfig(raw, base) {
    const out = Object.assign({}, DEFAULT_VOICE_CONFIG, base || {});
    if (!raw || typeof raw !== "object") return out;
    const boolKeys = [
      "enabled",
      "wakeEnabled",
      "continuousJournal",
      "emotionEnabled",
      "cueEnabled",
      "ttsEnabled",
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
    if (typeof raw.wakePhrase === "string" && raw.wakePhrase.trim()) {
      out.wakePhrase = raw.wakePhrase.trim();
    }
    if (typeof raw.stopPhrase === "string" && raw.stopPhrase.trim()) {
      out.stopPhrase = raw.stopPhrase.trim();
    }
    if (raw.ttsSpeed !== undefined && raw.ttsSpeed !== null && Number.isFinite(Number(raw.ttsSpeed))) {
      out.ttsSpeed = Math.max(0.6, Math.min(1.6, Number(raw.ttsSpeed)));
    }
    if (raw.retentionDays !== undefined && raw.retentionDays !== null && Number.isFinite(Number(raw.retentionDays))) {
      out.retentionDays = Math.max(0, Math.min(3650, Math.round(Number(raw.retentionDays))));
    }
    if (raw.companionPort !== undefined && raw.companionPort !== null && Number.isFinite(Number(raw.companionPort))) {
      out.companionPort = Math.max(1024, Math.min(65535, Math.round(Number(raw.companionPort))));
    }
    return out;
  }

  function normalizeSpokenText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function classifyVoiceCommand(rawText, stopPhrase) {
    const cleaned = normalizeSpokenText(rawText);
    if (!cleaned) return { kind: "empty", text: "" };
    const lower = cleaned.toLowerCase().replace(/[.!?]+$/g, "").trim();
    const stopNorm = normalizeSpokenText(stopPhrase || DEFAULT_VOICE_CONFIG.stopPhrase).toLowerCase();
    if (stopNorm && (lower === stopNorm || lower.endsWith(" " + stopNorm))) {
      return { kind: "cancel", text: "" };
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
    if (button.closest?.(`[${VOICE_CARD_ATTR}="1"], #${VOICE_PILL_ID}`)) return false;
    const aria = String(button.getAttribute("aria-label") || "");
    const title = String(button.getAttribute("title") || "");
    const testId = String(button.getAttribute("data-testid") || "");
    const combined = `${aria} ${title} ${testId}`;
    if (!VOICE_MIC_LABEL_RE.test(combined)) return false;
    if (/\b(settings|menu|close|dismiss|toggle\s+hey\s+agent)\b/i.test(combined)) return false;
    return true;
  }

  function findVoiceMicButton(node) {
    const btn = node?.closest?.("button");
    if (!btn) return null;
    return isVoiceMicButton(btn) ? btn : null;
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
    const getModEnabled = typeof options.isEnabled === "function" ? options.isEnabled : () => true;
    const getConversationId =
      typeof options.getConversationId === "function" ? options.getConversationId : () => "";
    const statusPollMs = Number(options.statusPollMs) > 0 ? Number(options.statusPollMs) : 2000;
    const eventsPollMs = Number(options.eventsPollMs) > 0 ? Number(options.eventsPollMs) : 1200;

    let config = sanitizeVoiceConfig(options.initialConfig || DEFAULT_VOICE_CONFIG);
    let status = null;
    let recording = false;
    let busy = false;
    let cursor = 0;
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
    let listenersBound = false;

    const getNow = () => Date.now();
    const isActive = () => !disposed && getModEnabled() !== false;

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
        return { text: flash, kind: recording ? "recording" : "ready" };
      }
      if (status?.error) return { text: "Voice offline", kind: "error" };
      if (busy) return { text: recording ? "Finishing..." : "Starting...", kind: "busy" };
      if (recording) return { text: "Listening", kind: "recording" };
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
      lines.push(`State: ${recording ? "recording" : status?.state || "idle"}`);
      lines.push(`Wake: ${config.wakeEnabled ? `"${config.wakePhrase}" (${status?.wakeActive ? "active" : "standby"})` : "disabled"}`);
      lines.push(`TTS: ${config.ttsEnabled ? `${config.ttsVoice} @ ${Number(config.ttsSpeed).toFixed(2)}x` : "disabled"}`);
      return lines.join(" · ");
    }

    function ensurePill() {
      if (!doc || !doc.createElement) return null;
      if (pillEl && pillEl.isConnected) return pillEl;
      const existing = doc.getElementById?.(VOICE_PILL_ID);
      if (existing) {
        pillEl = existing;
        pillDotEl = existing.querySelector?.(".agy-voice-pill-dot") || null;
        pillTextEl = existing.querySelector?.(".agy-voice-pill-text") || null;
        return pillEl;
      }
      const el = doc.createElement("button");
      el.id = VOICE_PILL_ID;
      el.type = "button";
      el.className = "agy-voice-pill";
      el.setAttribute("data-agy-voice-pill", "1");
      el.setAttribute("data-state", "idle");
      el.setAttribute("aria-live", "polite");
      el.title = "Hey Agent local voice (click to toggle dictation)";

      const dot = doc.createElement("span");
      dot.className = "agy-voice-pill-dot";
      dot.setAttribute("aria-hidden", "true");

      const txt = doc.createElement("span");
      txt.className = "agy-voice-pill-text";

      el.appendChild(dot);
      el.appendChild(txt);
      el.addEventListener("click", (ev) => {
        swallow(ev);
        if (!isActive() || config.enabled === false) return;
        void controlDictation(recording ? "stop" : "start");
      });

      const composer = doc.querySelector?.('.surface-composer-card, [data-agy-role="composer"]');
      const mountTarget = composer?.parentElement || doc.body || doc.documentElement;
      mountTarget?.appendChild?.(el);
      pillEl = el;
      pillDotEl = dot;
      pillTextEl = txt;
      return pillEl;
    }

    function paint() {
      const root = doc?.documentElement;
      const view = computePillView();
      if (root?.setAttribute && root?.removeAttribute) {
        const attrVal = !isActive() || config.enabled === false
          ? ""
          : busy
            ? "busy"
            : recording
              ? "recording"
              : status?.companionConnected
                ? "ready"
                : "";
        if (attrVal) root.setAttribute(VOICE_ATTR, attrVal);
        else root.removeAttribute(VOICE_ATTR);
      }

      if (doc && (view.text || pillEl)) {
        const el = ensurePill();
        if (el) {
          el.setAttribute("data-state", view.kind);
          el.hidden = !view.text;
          if (pillTextEl) pillTextEl.textContent = view.text;
        }
      }

      if (statusNodeEl) {
        statusNodeEl.textContent = formatStatusSummary();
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

    async function speak(text, opts = {}) {
      const cleaned = normalizeSpokenText(text);
      if (!cleaned) return { ok: false };
      return apiFetch("/_agy/voice/speak", {
        method: "POST",
        body: {
          text: cleaned,
          voice: opts.voice || config.ttsVoice,
          speed: opts.speed !== undefined ? opts.speed : config.ttsSpeed,
        },
      });
    }

    async function stopTts() {
      try {
        await apiFetch("/_agy/voice/stop-tts", { method: "POST", body: {} });
      } catch {}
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

    async function controlDictation(action) {
      if (busy) return null;
      busy = true;
      paint();
      try {
        if (action === "start") {
          void stopTts();
        }
        const convId = String(getConversationId() || "");
        const res = await apiFetch("/_agy/voice/dictation", {
          method: "POST",
          body: convId ? { action, conversationId: convId } : { action },
        });
        if (typeof res?.recording === "boolean") {
          recording = res.recording;
        } else if (action === "start") {
          recording = true;
        } else if (action === "stop" || action === "cancel") {
          recording = false;
        }
        showFlash(
          action === "start" ? "Listening" : action === "cancel" ? "Cancelled" : "Finishing",
          1200
        );
        return res;
      } catch (err) {
        showFlash(String(err?.message || err || "Voice error"), 3500);
        return null;
      } finally {
        busy = false;
        paint();
      }
    }

    async function updateConfig(patch) {
      const res = await apiFetch("/_agy/voice/config", {
        method: "POST",
        body: patch && typeof patch === "object" ? patch : {},
      });
      if (res?.config && typeof res.config === "object") {
        config = sanitizeVoiceConfig(res.config, config);
      } else {
        config = sanitizeVoiceConfig(patch, config);
      }
      paint();
      return config;
    }

    async function refreshStatus() {
      if (!isActive()) return null;
      try {
        const res = await apiFetch("/_agy/voice/status");
        status = res && typeof res === "object" ? res : null;
        if (typeof res?.recording === "boolean") recording = res.recording;
        if (res?.config && typeof res.config === "object") {
          config = sanitizeVoiceConfig(res.config, config);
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
        const cmd = classifyVoiceCommand(ev.text || ev.transcript || "", config.stopPhrase);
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
        const shouldSubmit = ev.action === "send" || (ev.action !== "draft" && config.wakeAction === "send");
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
      if (!isActive() || config.enabled === false) return;
      try {
        const convId = String(getConversationId() || "");
        const qs = new URLSearchParams();
        qs.set("since", String(cursor));
        if (convId) qs.set("conversationId", convId);
        const res = await apiFetch(`/_agy/voice/events?${qs.toString()}`);
        const events = Array.isArray(res?.events) ? res.events : [];
        let lastAckId = null;
        for (const ev of events) {
          await handleVoiceEvent(ev);
          if (ev?.id !== undefined) lastAckId = ev.id;
        }
        const nextCursor = Number.isFinite(Number(res?.cursor)) ? Number(res.cursor) : cursor;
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
      void controlDictation(recording ? "stop" : "start");
    }

    function onCaptureKeyDown(ev) {
      if (!isActive() || config.enabled === false) return;
      if (recording && ev?.key === "Escape") {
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
      subtitle.textContent = "Local wake-word dictation, voice commands, and Kokoro TTS via companion.";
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

      const addToggle = (key, label) => {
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
        grid.appendChild(row);
      };

      const addText = (key, label) => {
        const row = doc.createElement("label");
        row.className = "agy-voice-control-row";
        const span = doc.createElement("span");
        span.className = "agy-voice-control-label";
        span.textContent = label;
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "agy-voice-input";
        input.value = String(config[key] ?? "");
        input.setAttribute("data-voice-key", key);
        input.addEventListener("change", () => {
          void updateConfig({ [key]: input.value.trim() });
        });
        row.appendChild(span);
        row.appendChild(input);
        grid.appendChild(row);
      };

      const addNumber = (key, label, min, max, step = "1") => {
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
        grid.appendChild(row);
      };

      const addSelect = (key, label, opts) => {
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
        grid.appendChild(row);
      };

      addToggle("enabled", "Replace native dictation");
      addToggle("wakeEnabled", "Listen for wake phrase");
      addText("wakePhrase", "Wake phrase");
      addText("stopPhrase", "Spoken stop phrase");
      addSelect("wakeAction", "After a voice command", [
        { value: "send", label: "Send to active chat" },
        { value: "draft", label: "Draft in composer" },
      ]);
      addToggle("ttsEnabled", "Local spoken summaries");
      addText("ttsVoice", "Kokoro voice");
      addNumber("ttsSpeed", "Speech speed", 0.6, 1.6, "0.05");
      addToggle("emotionEnabled", "Acoustic delivery context");
      addToggle("cueEnabled", "Start and accepted sounds");
      addToggle("continuousJournal", "Continuous audio journal");
      addNumber("retentionDays", "Audio retention (days)", 0, 3650, "1");
      addNumber("companionPort", "Companion port", 1024, 65535, "1");

      card.appendChild(grid);
      return card;
    }

    function bindListeners() {
      if (listenersBound || !win?.addEventListener) return;
      listenersBound = true;
      for (const type of ACTIVATION_EVENTS) {
        win.addEventListener(type, onCaptureActivate, true);
      }
      win.addEventListener("keydown", onCaptureKeyDown, true);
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
    }

    function destroy() {
      disposed = true;
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
      if (eventsTimer) { clearInterval(eventsTimer); eventsTimer = null; }
      if (listenersBound && win?.removeEventListener) {
        for (const type of ACTIVATION_EVENTS) {
          win.removeEventListener(type, onCaptureActivate, true);
        }
        win.removeEventListener("keydown", onCaptureKeyDown, true);
        listenersBound = false;
      }
      if (pillEl) {
        try { pillEl.remove(); } catch {}
        pillEl = null;
        pillDotEl = null;
        pillTextEl = null;
      }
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
      buildSettingsCard,
      getState: () => ({
        config: { ...config },
        status,
        recording,
        busy,
        cursor,
      }),
    };
  }

  const api = {
    DEFAULT_VOICE_CONFIG,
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
