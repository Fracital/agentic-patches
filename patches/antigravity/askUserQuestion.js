(function initAskUserQuestionModule(rootFactory) {
  const api = rootFactory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    try {
      window.__agyAskUserQuestion?.stopAskUserPolling?.();
      window.__agyAskUserQuestion?.closeAskUserQuestionPicker?.();
    } catch {}
    window.__agyAskUserQuestion = api;
  }
})(function createAskUserQuestionApi() {
  "use strict";

  const ASK_USER_QUESTION_TOOL_NAME = "ask_user_question";
  const PROTOCOL_MARKER = "[ASK_USER_QUESTION_PROTOCOL]";
  const QUESTION_ENTRY_KIND = "agent_question";
  const ANSWER_ENTRY_KIND = "user_question_answer";
  const AGENT_QUESTION_MARKER = "[AGENT_QUESTION]";
  const USER_ANSWER_MARKER = "[USER_ANSWER_TO_QUESTION]";
  const TRANSCRIPT_STORAGE_PREFIX = "agy:ask-user-transcript:v1:";
  const MAX_TRANSCRIPT_ENTRIES_PER_CONV = 200;
  let globalTranscriptSeq = 0;
  const DEFAULT_MAX_ROUNDS = 1;
  const HARD_MAX_ROUNDS = 2;
  const MAX_QUESTIONS_PER_CALL = 4;
  const MAX_OPTIONS_PER_QUESTION = 4;
  const DEFAULT_PENDING_TIMEOUT_MS = 5 * 60_000;
  const DEFAULT_UNACKED_TIMEOUT_MS = 20_000;
  const DEFAULT_MAX_UNACKED_LIFETIME_MS = 10 * 60_000;
  const MAX_PENDING_QUESTIONS = 64;
  const MAX_TRACKED_CONVS = 1000;
  const MAX_ID_LEN = 64;
  const MAX_HEADER_LEN = 100;
  const MAX_QUESTION_LEN = 500;
  const MAX_LABEL_LEN = 160;
  const MAX_DESC_LEN = 300;
  const MAX_ANSWER_LEN = 2000;
  const MAX_ANSWER_ITEMS = MAX_OPTIONS_PER_QUESTION;
  const MAX_ACCUM_TEXT_CHARS = 65536;
  const MAX_JSON_BUFFER_BYTES = 4 * 1024 * 1024;
  const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf"]);

  const ASK_USER_QUESTION_PROMPT_BLOCK = [
    PROTOCOL_MARKER,
    "## Clarifying Questions (ask_user_question / AskUserQuestion)",
    "- You have access to the `ask_user_question` tool (Claude Code `AskUserQuestion` style) to ask the user concise clarifying questions BEFORE proceeding.",
    "- Necessity gate: ONLY call `ask_user_question` when the user's request has genuine, material ambiguity that would cause you to build or change the wrong thing. Do NOT call it when the intent is already clear, concrete, or low-risk; prefer proceeding with a briefly stated assumption when the cost of being wrong is low.",
    "- Round cap: ask at most 1 round (hard cap 2 rounds) per user prompt. Never loop on clarifying questions.",
    "- Schema: call `ask_user_question` with `{ \"questions\": [{ \"id\": \"q1\", \"header\": \"Short topic\", \"question\": \"Clear question?\", \"multiSelect\": false, \"options\": [{ \"label\": \"Option A\", \"description\": \"Why choose A\", \"recommended\": true }, { \"label\": \"Option B\", \"description\": \"Why choose B\", \"recommended\": false }] }] }`.",
    "- Provide 1 to 4 concise questions and 2 to 4 recommended preset options per question (mark the best option `recommended: true`). Do NOT include a generic \"Other\" or \"Custom\" option; the UI always provides a free-text custom answer input automatically.",
    "- Fallback for providers without native tool calling: emit `<ask_user_question>{\"questions\":[...]}</ask_user_question>` as your entire response and stop so the patch layer can present the picker and resume with the user's answers.",
  ].join("\n");

  function buildToolDeclaration() {
    return {
      name: ASK_USER_QUESTION_TOOL_NAME,
      description:
        "Ask the user 1-4 concise clarifying questions with 2-4 recommended preset options (plus automatic custom free-text input) ONLY when genuine ambiguity would cause you to build the wrong thing.",
      parameters: {
        type: "OBJECT",
        properties: {
          questions: {
            type: "ARRAY",
            description: "1 to 4 clarifying questions to present to the user.",
            items: {
              type: "OBJECT",
              properties: {
                id: { type: "STRING", description: "Short unique question id (e.g. q1)." },
                header: { type: "STRING", description: "Short topic label (e.g. Framework, Auth)." },
                question: { type: "STRING", description: "The clarifying question to ask." },
                multiSelect: { type: "BOOLEAN", description: "Allow selecting multiple options." },
                options: {
                  type: "ARRAY",
                  description: "2 to 4 preset options. Mark the best choice with recommended: true.",
                  items: {
                    type: "OBJECT",
                    properties: {
                      label: { type: "STRING", description: "Short option label." },
                      description: { type: "STRING", description: "Brief rationale or tradeoff." },
                      recommended: { type: "BOOLEAN", description: "True for the recommended default." },
                    },
                    required: ["label"],
                  },
                },
              },
              required: ["question", "options"],
            },
          },
        },
        required: ["questions"],
      },
    };
  }

  function isSyntheticCustomOption(label) {
    const clean = String(label || "").trim().toLowerCase();
    return /^(?:other|custom|custom answer|something else|none of the above|specify)$/i.test(clean);
  }

  function validateQuestions(rawArgs) {
    const rawList = Array.isArray(rawArgs)
      ? rawArgs
      : Array.isArray(rawArgs?.questions)
        ? rawArgs.questions
        : [];
    const out = [];
    const seenIds = new Set();
    for (let i = 0; i < rawList.length && out.length < MAX_QUESTIONS_PER_CALL; i += 1) {
      const q = rawList[i];
      if (!q || typeof q !== "object") continue;
      const fullQuestion = String(q.fullQuestion || q.rawQuestion || q.question || q.prompt || q.text || "").trim();
      if (!fullQuestion) continue;
      const question = fullQuestion.slice(0, MAX_QUESTION_LEN);
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      const options = [];
      const seenLabels = new Set();
      for (const opt of rawOpts) {
        if (options.length >= MAX_OPTIONS_PER_QUESTION) break;
        const label = (typeof opt === "string" ? opt.trim() : String(opt?.label || opt?.title || "").trim()).slice(0, MAX_LABEL_LEN);
        if (!label || isSyntheticCustomOption(label)) continue;
        const key = label.toLowerCase();
        if (seenLabels.has(key)) continue;
        seenLabels.add(key);
        options.push({
          label,
          description: typeof opt === "object" && opt?.description ? String(opt.description).trim().slice(0, MAX_DESC_LEN) : "",
          recommended: Boolean(typeof opt === "object" && opt?.recommended),
        });
      }
      if (options.length < 2) continue;
      if (!options.some((o) => o.recommended)) {
        options[0].recommended = true;
      }
      const rawId = String(q.id || "").trim().slice(0, MAX_ID_LEN);
      let safeId = rawId && !FORBIDDEN_KEYS.has(rawId) && !seenIds.has(rawId) ? rawId : `q${out.length + 1}`;
      while (seenIds.has(safeId)) {
        safeId = `${safeId}_${out.length + 1}`;
      }
      seenIds.add(safeId);
      out.push({
        id: safeId,
        header: String(q.header || q.topic || `Question ${out.length + 1}`).trim().slice(0, MAX_HEADER_LEN),
        question,
        ...(fullQuestion.length > MAX_QUESTION_LEN ? { fullQuestion } : {}),
        multiSelect: Boolean(q.multiSelect),
        options,
      });
    }
    return out;
  }

  function extractAskUserCalls(text) {
    const raw = String(text || "");
    if (!raw) return [];
    const calls = [];
    const tagRe = /<ask_user_question>\s*([\s\S]*?)\s*<\/ask_user_question>/gi;
    let m;
    while ((m = tagRe.exec(raw)) !== null) {
      try {
        const parsed = JSON.parse(m[1].trim());
        const questions = validateQuestions(parsed);
        if (questions.length > 0) {
          calls.push({ name: ASK_USER_QUESTION_TOOL_NAME, args: { questions } });
        }
      } catch {}
    }
    if (calls.length > 0) return calls;
    const fenceRe = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
    while ((m = fenceRe.exec(raw)) !== null) {
      const inner = m[1].trim();
      if (!inner.includes("questions")) continue;
      try {
        const parsed = JSON.parse(inner);
        if (parsed && (parsed.tool === ASK_USER_QUESTION_TOOL_NAME || parsed.name === ASK_USER_QUESTION_TOOL_NAME || Array.isArray(parsed.questions))) {
          const questions = validateQuestions(parsed.args || parsed);
          if (questions.length > 0) {
            calls.push({ name: ASK_USER_QUESTION_TOOL_NAME, args: { questions } });
          }
        }
      } catch {}
    }
    return calls;
  }

  function isAskUserToolName(name) {
    const clean = String(name || "").replace(/^[^:]+:/, "").trim().toLowerCase();
    return clean === ASK_USER_QUESTION_TOOL_NAME || clean === "askuserquestion";
  }

  function extractAskUserFunctionCallsFromGeminiPayload(payloadObj) {
    if (!payloadObj || typeof payloadObj !== "object") return [];
    const root = payloadObj.response && typeof payloadObj.response === "object" ? payloadObj.response : payloadObj;
    const candidates = Array.isArray(root.candidates) ? root.candidates : [];
    const found = [];
    for (const cand of candidates) {
      const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
      for (const part of parts) {
        const fc = part?.functionCall || part?.function_call;
        if (fc && isAskUserToolName(fc.name)) {
          const questions = validateQuestions(fc.args || {});
          if (questions.length > 0) {
            found.push({
              id: fc.id || undefined,
              name: ASK_USER_QUESTION_TOOL_NAME,
              args: { questions },
            });
          }
        }
      }
    }
    return found;
  }

  function formatAnswersForModel(questions, answersMap, opts = {}) {
    const skipped = Boolean(opts.skipped);
    const list = Array.isArray(questions) ? questions : [];
    const map = answersMap && typeof answersMap === "object" && !Array.isArray(answersMap) ? answersMap : {};
    const entries = [];
    const summaryLines = [];
    for (const q of list) {
      if (!Object.prototype.hasOwnProperty.call(map, q.id)) continue;
      const ans = map[q.id];
      let val = "";
      let kind = "preset";
      if (typeof ans === "string") {
        val = ans.trim().slice(0, MAX_ANSWER_LEN);
      } else if (Array.isArray(ans)) {
        val = ans.slice(0, MAX_ANSWER_ITEMS).map((x) => String(x || "").trim()).filter(Boolean).join(", ").slice(0, MAX_ANSWER_LEN);
      } else if (ans && typeof ans === "object") {
        kind = ans.kind === "custom" ? "custom" : "preset";
        val = (Array.isArray(ans.value)
          ? ans.value.slice(0, MAX_ANSWER_ITEMS).map((x) => String(x || "").trim()).filter(Boolean).join(", ")
          : String(ans.value || "").trim()).slice(0, MAX_ANSWER_LEN);
      }
      if (!val) continue;
      entries.push({ id: q.id, header: q.header, question: q.question, kind, answer: val });
      summaryLines.push(`- ${q.header || q.question}: ${val}`);
    }
    if (skipped || entries.length === 0) {
      return {
        skipped: true,
        answers: [],
        summary: "User skipped clarifying questions. Proceed immediately using your recommended defaults.",
      };
    }
    return {
      skipped: false,
      answers: entries,
      summary: `[Clarifications]\n${summaryLines.join("\n")}`,
    };
  }

  function formatQuestionPromptBlock(questions, opts = {}) {
    const list = validateQuestions(questions);
    const source = opts.source ? ` (${String(opts.source).trim()})` : "";
    if (list.length === 0) return "";
    const lines = [`${AGENT_QUESTION_MARKER} Question asked by agent${source}`];
    for (let i = 0; i < list.length; i += 1) {
      const q = list[i];
      const header = q.header ? `${q.header}: ` : "";
      lines.push(`${i + 1}. ${header}${q.question}`);
      if (Array.isArray(q.options) && q.options.length > 0) {
        const optLabels = q.options.map((o) => (o.recommended ? `${o.label} (Recommended)` : o.label)).join(" | ");
        lines.push(`   Options: ${optLabels}`);
      }
    }
    return lines.join("\n");
  }

  function formatAnswerPromptBlock(questions, answersMap, opts = {}) {
    const formatted = formatAnswersForModel(questions, answersMap, opts);
    if (formatted.skipped) {
      return `${USER_ANSWER_MARKER} Your answer to agent question\n- (Skipped; proceed with recommended defaults)`;
    }
    const lines = [`${USER_ANSWER_MARKER} Your answer to agent question`];
    for (const a of formatted.answers) {
      const label = a.header || a.question || a.id;
      const customTag = a.kind === "custom" ? " (custom)" : "";
      lines.push(`- ${label}: ${a.answer}${customTag}`);
    }
    return lines.join("\n");
  }

  function classifyTranscriptMessage(msg) {
    if (!msg || typeof msg !== "object") return "user_typed";
    if (msg.kind === QUESTION_ENTRY_KIND) return QUESTION_ENTRY_KIND;
    if (msg.kind === ANSWER_ENTRY_KIND) return ANSWER_ENTRY_KIND;
    const text = String(msg.text ?? msg.content ?? "");
    if (text.includes(AGENT_QUESTION_MARKER)) return QUESTION_ENTRY_KIND;
    if (text.includes(USER_ANSWER_MARKER)) return ANSWER_ENTRY_KIND;
    return "user_typed";
  }

  function createTranscriptEntry({
    kind = QUESTION_ENTRY_KIND,
    id = "",
    conversationId = "",
    questions = [],
    answers = {},
    skipped = false,
    source = "tool",
    timestamp = "",
    seq = null,
  } = {}) {
    const normKind = kind === ANSWER_ENTRY_KIND ? ANSWER_ENTRY_KIND : QUESTION_ENTRY_KIND;
    const safeSeq = Number.isFinite(Number(seq)) && Number(seq) > 0 ? Math.floor(Number(seq)) : ++globalTranscriptSeq;
    if (safeSeq > globalTranscriptSeq) globalTranscriptSeq = safeSeq;
    const validQs = validateQuestions(questions);
    const text =
      normKind === QUESTION_ENTRY_KIND
        ? formatQuestionPromptBlock(validQs, { source })
        : formatAnswerPromptBlock(validQs, answers, { skipped });
    return {
      kind: normKind,
      id: String(id || "").trim(),
      conversationId: String(conversationId || "").trim().toLowerCase(),
      source: String(source || "tool").trim(),
      skipped: Boolean(skipped),
      seq: safeSeq,
      timestamp: timestamp || new Date().toISOString(),
      questions: validQs,
      answers: normKind === ANSWER_ENTRY_KIND ? JSON.parse(JSON.stringify(answers || {})) : null,
      text,
      label:
        normKind === QUESTION_ENTRY_KIND
          ? "Question asked by agent"
          : "Your answer to agent question",
    };
  }

  function resolveTranscriptStorage(storage) {
    if (storage && typeof storage.getItem === "function" && typeof storage.setItem === "function") {
      return storage;
    }
    try {
      if (typeof window !== "undefined" && window.localStorage && typeof window.localStorage.getItem === "function") {
        return window.localStorage;
      }
    } catch {}
    return null;
  }

  function loadTranscriptEntries(conversationId, storage = null) {
    const st = resolveTranscriptStorage(storage);
    const cid = String(conversationId || "").trim().toLowerCase();
    if (!st || !cid) return [];
    try {
      const raw = st.getItem(`${TRANSCRIPT_STORAGE_PREFIX}${cid}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function persistTranscriptEntry(entry, storage = null) {
    const st = resolveTranscriptStorage(storage);
    const cid = String(entry?.conversationId || "").trim().toLowerCase();
    if (!st || !cid || !entry || !entry.id) return false;
    const existing = loadTranscriptEntries(cid, st);
    if (existing.some((e) => e && e.id === entry.id && e.kind === entry.kind)) {
      return true;
    }
    const next = [...existing, entry].sort((a, b) => (Number(a?.seq) || 0) - (Number(b?.seq) || 0));
    const bounded = next.slice(-MAX_TRANSCRIPT_ENTRIES_PER_CONV);
    try {
      st.setItem(`${TRANSCRIPT_STORAGE_PREFIX}${cid}`, JSON.stringify(bounded));
      return true;
    } catch {
      return false;
    }
  }

  function renderTranscriptEntryElement(entry) {
    if (typeof document === "undefined" || !entry || typeof entry !== "object") return null;
    const isQ = entry.kind === QUESTION_ENTRY_KIND;
    const card = document.createElement("div");
    card.setAttribute("role", "note");
    card.setAttribute("data-agy-own", "1");
    card.setAttribute("data-agy-ask-user-transcript", "1");
    card.setAttribute("data-agy-message-kind", isQ ? QUESTION_ENTRY_KIND : ANSWER_ENTRY_KIND);
    card.setAttribute("data-question-request-id", String(entry.id || ""));
    if (entry.conversationId) {
      card.setAttribute("data-question-conversation-id", String(entry.conversationId));
    }
    card.className = isQ
      ? "agy-ask-user-transcript-card agy-ask-user-transcript-question rounded-lg border border-border bg-card/80 px-3 py-2 my-1.5 text-sm"
      : "agy-ask-user-transcript-card agy-ask-user-transcript-answer rounded-lg border border-primary/40 bg-secondary/70 px-3 py-2 my-1.5 text-sm";

    const badge = document.createElement("div");
    badge.className = isQ
      ? "agy-ask-user-transcript-label text-xs font-semibold uppercase tracking-wide opacity-80 mb-1"
      : "agy-ask-user-transcript-label text-xs font-semibold uppercase tracking-wide text-primary mb-1";
    badge.textContent = isQ ? "Question asked by agent" : "Your answer to agent question";
    card.appendChild(badge);

    const body = document.createElement("div");
    body.className = "agy-ask-user-transcript-body whitespace-pre-wrap text-sm";
    body.textContent = String(entry.text || "")
      .replace(/^\[(?:AGENT_QUESTION|USER_ANSWER_TO_QUESTION)\][^\n]*\n?/, "")
      .trim();
    card.appendChild(body);
    return card;
  }

  function appendTranscriptEntryToDom(entry, containerEl = null) {
    if (typeof document === "undefined" || !entry || !entry.id) return null;
    const host =
      containerEl ||
      document.querySelector?.("[data-agy-ask-user-transcript-log='1']") ||
      document.querySelector?.("main, [role='log']") ||
      null;
    if (!host || typeof host.appendChild !== "function") return null;
    if (typeof host.querySelector === "function") {
      const existing = host.querySelector(
        `[data-agy-ask-user-transcript="1"][data-question-request-id="${entry.id}"][data-agy-message-kind="${entry.kind}"]`
      );
      if (existing) return existing;
    }
    const el = renderTranscriptEntryElement(entry);
    if (el) host.appendChild(el);
    return el;
  }

  function hydrateTranscriptEntries(conversationId, opts = {}) {
    if (typeof document === "undefined") return 0;
    const cid = String(conversationId || "").trim().toLowerCase();
    if (!cid) return 0;
    const entries = loadTranscriptEntries(cid, opts.storage || null);
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    const sorted = entries
      .filter((e) => e && typeof e === "object" && e.id)
      .slice()
      .sort((a, b) => (Number(a?.seq) || 0) - (Number(b?.seq) || 0));
    const host =
      opts.containerEl ||
      document.querySelector?.("[data-agy-ask-user-transcript-log='1']") ||
      document.querySelector?.("main, [role='log']") ||
      null;
    if (!host || typeof host.appendChild !== "function") return 0;
    let inserted = 0;
    for (const entry of sorted) {
      if (typeof host.querySelector === "function") {
        const already = host.querySelector(
          `[data-agy-ask-user-transcript="1"][data-question-request-id="${entry.id}"][data-agy-message-kind="${entry.kind}"]`
        );
        if (already) continue;
      }
      const el = renderTranscriptEntryElement(entry);
      if (el) {
        host.appendChild(el);
        inserted += 1;
      }
    }
    return inserted;
  }

  function resolveAskUserDiagLogPath() {
    try {
      if (typeof process === "undefined" || typeof require !== "function") return "";
      if (process.env && process.env.AGY_ASK_USER_DIAG_LOG) return String(process.env.AGY_ASK_USER_DIAG_LOG);
      const pathMod = require("path");
      const osMod = require("os");
      const base = process.env && process.env.APPDATA
        ? process.env.APPDATA
        : pathMod.join(osMod.homedir(), ".config");
      return pathMod.join(base, "agentic-patches", "logs", "ask-user-diagnostics.log");
    } catch {
      return "";
    }
  }
  const ASK_USER_DIAG_LOG_PATH = resolveAskUserDiagLogPath();
  const ASK_USER_DIAG_MAX_BYTES = 1024 * 1024;

  function appendAskUserDiagnostic(event, meta) {
    try {
      if (typeof process === "undefined" || typeof require !== "function") return;
      if (process.env?.AGY_ASK_USER_DIAG === "0") return;
      if (!ASK_USER_DIAG_LOG_PATH) return;
      const fsMod = require("fs");
      const pathMod = require("path");
      try { fsMod.mkdirSync(pathMod.dirname(ASK_USER_DIAG_LOG_PATH), { recursive: true }); } catch {}
      const line = `${new Date().toISOString()} ${String(event || "event")} ${JSON.stringify(meta || {})}\n`;
      const lineBytes = typeof Buffer !== "undefined" ? Buffer.byteLength(line, "utf8") : line.length;
      try {
        const st = fsMod.statSync(ASK_USER_DIAG_LOG_PATH);
        if (st.size + lineBytes > ASK_USER_DIAG_MAX_BYTES) {
          const buf = fsMod.readFileSync(ASK_USER_DIAG_LOG_PATH);
          const keepFrom = Math.floor(buf.length / 2);
          const nlIdx = buf.indexOf(10, keepFrom);
          const tail = nlIdx >= 0 ? buf.subarray(nlIdx + 1) : buf.subarray(keepFrom);
          fsMod.writeFileSync(ASK_USER_DIAG_LOG_PATH, tail);
        }
      } catch {}
      fsMod.appendFileSync(ASK_USER_DIAG_LOG_PATH, line, "utf8");
    } catch {}
  }

  function buildResumedGeminiRequest(origReqObj, functionCall, answersPayload) {
    const cloned = JSON.parse(JSON.stringify(origReqObj || {}));
    const target = cloned.request && typeof cloned.request === "object" ? cloned.request : cloned;
    if (!Array.isArray(target.contents)) target.contents = [];
    const qs = functionCall?.args?.questions || [];
    const ansMap = Object.create(null);
    if (answersPayload && Array.isArray(answersPayload.answers)) {
      for (const a of answersPayload.answers) {
        if (a && a.id) ansMap[a.id] = { kind: a.kind || "preset", value: a.answer };
      }
    }
    const visibleTranscript = {
      questionKind: QUESTION_ENTRY_KIND,
      answerKind: ANSWER_ENTRY_KIND,
      questionBlock: formatQuestionPromptBlock(qs, { source: "tool" }),
      answerBlock: formatAnswerPromptBlock(qs, ansMap, { skipped: Boolean(answersPayload?.skipped) }),
    };
    const fcPart = {
      ...(functionCall?.thoughtSignature ? { thoughtSignature: functionCall.thoughtSignature } : {}),
      functionCall: {
        ...(functionCall?.id ? { id: functionCall.id } : {}),
        name: ASK_USER_QUESTION_TOOL_NAME,
        args: functionCall?.args || { questions: [] },
      },
    };
    const frPart = {
      functionResponse: {
        ...(functionCall?.id ? { id: functionCall.id } : {}),
        name: ASK_USER_QUESTION_TOOL_NAME,
        response: {
          ...(answersPayload || { skipped: true, answers: [] }),
          visibleTranscript,
        },
      },
    };
    target.contents.push({ role: "model", parts: [fcPart] });
    target.contents.push({ role: "user", parts: [frPart] });
    try {
      const respObj = frPart.functionResponse.response;
      const respJson = JSON.stringify(respObj);
      const responseBytes = typeof Buffer !== "undefined" ? Buffer.byteLength(respJson, "utf8") : respJson.length;
      appendAskUserDiagnostic("resume_payload_shape", {
        hasAnswersPayload: Boolean(answersPayload),
        responseKeys: Object.keys(respObj),
        answerCount: Array.isArray(answersPayload?.answers) ? answersPayload.answers.length : 0,
        answerKinds: Array.isArray(answersPayload?.answers) ? answersPayload.answers.map((a) => String(a?.kind || "unknown")) : [],
        responseBytes,
      });
    } catch {}
    return cloned;
  }

  function appendAskUserPromptText(existingText) {
    const base = String(existingText || "");
    if (base.includes(PROTOCOL_MARKER)) return base;
    return base ? `${base}\n\n${ASK_USER_QUESTION_PROMPT_BLOCK}` : ASK_USER_QUESTION_PROMPT_BLOCK;
  }

  function injectAskUserQuestionIntoGeminiRequest(reqObj, opts = {}) {
    if (!reqObj || typeof reqObj !== "object") return { changed: false, reqObj };
    if (opts.enabled === false || opts.isUtility === true) return { changed: false, reqObj };
    const maxRounds = Number.isFinite(Number(opts.maxRounds))
      ? Math.max(0, Math.min(HARD_MAX_ROUNDS, Math.floor(Number(opts.maxRounds))))
      : HARD_MAX_ROUNDS;
    const currentRound = Number.isFinite(Number(opts.round)) ? Math.max(0, Math.floor(Number(opts.round))) : 0;
    if (currentRound >= maxRounds) return { changed: false, reqObj };

    const target = reqObj.request && typeof reqObj.request === "object" ? reqObj.request : reqObj;
    let changed = false;

    // 1. Inject system prompt awareness.
    const si = target.systemInstruction || target.system_instruction;
    if (si && typeof si === "object" && Array.isArray(si.parts)) {
      const hasMarker = si.parts.some((p) => typeof p?.text === "string" && p.text.includes(PROTOCOL_MARKER));
      if (!hasMarker) {
        si.parts.push({ text: ASK_USER_QUESTION_PROMPT_BLOCK });
        changed = true;
      }
    } else if (typeof si === "string") {
      if (!si.includes(PROTOCOL_MARKER)) {
        target.systemInstruction = { parts: [{ text: appendAskUserPromptText(si) }] };
        if ("system_instruction" in target) delete target.system_instruction;
        changed = true;
      }
    } else {
      target.systemInstruction = { parts: [{ text: ASK_USER_QUESTION_PROMPT_BLOCK }] };
      changed = true;
    }

    // 2. Register tool declaration unless explicitly disabled for toolless providers.
    if (opts.injectTool !== false) {
      if (!Array.isArray(target.tools)) target.tools = [];
      let declGroup = target.tools.find(
        (g) => g && (Array.isArray(g.functionDeclarations) || Array.isArray(g.function_declarations))
      );
      if (!declGroup) {
        declGroup = { functionDeclarations: [] };
        target.tools.push(declGroup);
      }
      const key = Array.isArray(declGroup.functionDeclarations) ? "functionDeclarations" : "function_declarations";
      const alreadyDeclared = declGroup[key].some((d) => isAskUserToolName(d?.name));
      if (!alreadyDeclared) {
        declGroup[key].push(buildToolDeclaration());
        changed = true;
      }
    }

    return { changed, reqObj };
  }

  function createQuestionState(opts = {}) {
    const maxRounds = Number.isFinite(Number(opts.maxRounds))
      ? Math.max(1, Math.min(HARD_MAX_ROUNDS, Math.floor(Number(opts.maxRounds))))
      : HARD_MAX_ROUNDS;
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs))
      ? Math.max(20, Math.floor(Number(opts.timeoutMs)))
      : DEFAULT_PENDING_TIMEOUT_MS;
    const explicitUnacked = Number.isFinite(Number(opts.unackedTimeoutMs));
    const unackedTimeoutMs = explicitUnacked
      ? Math.max(20, Math.floor(Number(opts.unackedTimeoutMs)))
      : Math.min(timeoutMs, DEFAULT_UNACKED_TIMEOUT_MS);
    const maxUnackedLifetimeMs = Number.isFinite(Number(opts.maxUnackedLifetimeMs))
      ? Math.max(20, Math.floor(Number(opts.maxUnackedLifetimeMs)))
      : DEFAULT_MAX_UNACKED_LIFETIME_MS;
    const pending = new Map();
    const roundsByConv = new Map();
    const transcriptByConv = new Map();
    let seq = 0;
    let transcriptSeq = 0;

    function normConv(cid) {
      return String(cid || "").trim().toLowerCase() || "__global__";
    }

    function recordTranscriptEntry(entry) {
      if (!entry || typeof entry !== "object") return null;
      const cid = normConv(entry.conversationId);
      let list = transcriptByConv.get(cid);
      if (!list) {
        list = [];
        transcriptByConv.set(cid, list);
      }
      if (!list.some((e) => e.id === entry.id && e.kind === entry.kind)) {
        list.push(entry);
        if (list.length > MAX_TRANSCRIPT_ENTRIES_PER_CONV) {
          list.splice(0, list.length - MAX_TRANSCRIPT_ENTRIES_PER_CONV);
        }
      }
      return entry;
    }

    function getTranscript(conversationId) {
      const list = transcriptByConv.get(normConv(conversationId));
      return list ? list.map((e) => ({ ...e })) : [];
    }

    function getRounds(conversationId) {
      return roundsByConv.get(normConv(conversationId)) || 0;
    }

    function canAsk(conversationId) {
      return getRounds(conversationId) < maxRounds;
    }

    function resetRounds(conversationId) {
      roundsByConv.delete(normConv(conversationId));
    }

    function createPending({ conversationId = "", questions = [], modelHint = "", source = "tool" } = {}) {
      const valid = validateQuestions(questions);
      if (valid.length === 0) return null;
      const cid = normConv(conversationId);
      const curRounds = roundsByConv.get(cid) || 0;
      if (curRounds >= maxRounds) return null;
      if (roundsByConv.size >= MAX_TRACKED_CONVS && !roundsByConv.has(cid)) {
        const oldestConv = roundsByConv.keys().next().value;
        if (oldestConv !== undefined) roundsByConv.delete(oldestConv);
      }
      if (pending.size >= MAX_PENDING_QUESTIONS) {
        const oldestId = pending.keys().next().value;
        if (oldestId !== undefined) cancelPending(oldestId);
      }
      roundsByConv.set(cid, curRounds + 1);
      seq += 1;
      const id = `auq_${Date.now()}_${seq}`;
      let resolveFn = null;
      const promise = new Promise((resolve) => {
        resolveFn = resolve;
      });
      const createdAt = Date.now();
      const hardUnackedCeilingMs = maxUnackedLifetimeMs;
      const effectiveUnackedMs = Math.min(hardUnackedCeilingMs, unackedTimeoutMs);
      const releaseUnacked = () => {
        const entry = pending.get(id);
        if (!entry || entry.acked) return;
        pending.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.unackedTimer) clearTimeout(entry.unackedTimer);
        entry.timer = null;
        entry.unackedTimer = null;
        entry.resolve({
          skipped: true,
          timedOut: true,
          unacked: true,
          answers: [],
          summary:
            "No UI renderer acknowledged the clarifying question within timeout (possible auth or bridge error). Proceed immediately using your recommended defaults.",
        });
      };
      const scheduleUnackedTimer = (delayMs) => {
        const t = setTimeout(releaseUnacked, Math.max(1, delayMs));
        if (typeof t.unref === "function") t.unref();
        return t;
      };
      const unackedTimer = scheduleUnackedTimer(effectiveUnackedMs);

      pending.set(id, {
        id,
        conversationId: String(conversationId || "").trim().toLowerCase(),
        questions: valid,
        modelHint: String(modelHint || ""),
        createdAt,
        source: String(source || "tool").trim() || "tool",
        acked: false,
        timer: null,
        unackedTimer,
        extendUnacked: () => {
          const entry = pending.get(id);
          if (!entry || entry.acked) return;
          const remaining = hardUnackedCeilingMs - (Date.now() - createdAt);
          if (remaining <= 0) {
            releaseUnacked();
            return;
          }
          if (entry.unackedTimer) clearTimeout(entry.unackedTimer);
          entry.unackedTimer = scheduleUnackedTimer(Math.min(effectiveUnackedMs, remaining));
        },
        resolve: resolveFn,
      });
      const qEntry = createTranscriptEntry({
        kind: QUESTION_ENTRY_KIND,
        id,
        conversationId: String(conversationId || "").trim().toLowerCase(),
        questions: valid,
        source: String(source || "tool").trim() || "tool",
        seq: ++transcriptSeq,
      });
      recordTranscriptEntry(qEntry);
      return { id, questions: valid, round: curRounds + 1, maxRounds, promise };
    }

    function getPending(filter = {}) {
      const filterCid = String(filter?.conversationId || "").trim().toLowerCase();
      const strict = Boolean(filter?.strict);
      const out = [];
      for (const entry of pending.values()) {
        // Any authenticated poll proves a live renderer is attached; extend unacked deadline
        // so a pending question in another conversation survives until the user switches back.
        if (!entry.acked && typeof entry.extendUnacked === "function") {
          entry.extendUnacked();
        }
        if (strict) {
          if (!filterCid || entry.conversationId !== filterCid) continue;
        } else if (filterCid && entry.conversationId && entry.conversationId !== filterCid) {
          continue;
        }
        out.push({
          id: entry.id,
          conversationId: entry.conversationId,
          questions: entry.questions,
          modelHint: entry.modelHint,
          createdAt: entry.createdAt,
          acked: entry.acked,
        });
      }
      return out;
    }

    function ack(id) {
      const key = String(id || "").trim();
      const entry = pending.get(key);
      if (!entry) return false;
      if (!entry.acked) {
        entry.acked = true;
        if (entry.unackedTimer) {
          clearTimeout(entry.unackedTimer);
          entry.unackedTimer = null;
        }
        // Start the fresh interactive answer window ONLY once the picker has mounted and acked.
        const answerTimer = setTimeout(() => {
          const cur = pending.get(key);
          if (!cur) return;
          pending.delete(key);
          if (cur.unackedTimer) clearTimeout(cur.unackedTimer);
          cur.timer = null;
          cur.unackedTimer = null;
          cur.resolve({
            skipped: true,
            timedOut: true,
            answers: [],
            summary: "User did not answer within timeout. Proceed immediately using your recommended defaults.",
          });
        }, timeoutMs);
        if (typeof answerTimer.unref === "function") answerTimer.unref();
        entry.timer = answerTimer;
      }
      return true;
    }

    function submitAnswer({ id, answers = {}, skipped = false } = {}) {
      const key = String(id || "").trim();
      const entry = pending.get(key);
      if (!entry) return { ok: false, error: "Pending question not found or expired" };
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.unackedTimer) clearTimeout(entry.unackedTimer);
      entry.timer = null;
      entry.unackedTimer = null;
      pending.delete(key);
      const formatted = formatAnswersForModel(entry.questions, answers, { skipped });
      const aEntry = createTranscriptEntry({
        kind: ANSWER_ENTRY_KIND,
        id: key,
        conversationId: entry.conversationId,
        questions: entry.questions,
        answers,
        skipped,
        source: String(entry.source || "tool").trim() || "tool",
        seq: ++transcriptSeq,
      });
      recordTranscriptEntry(aEntry);
      entry.resolve(formatted);
      return { ok: true, id: key, result: formatted };
    }

    function cancelPending(id) {
      const key = String(id || "").trim();
      const entry = pending.get(key);
      if (!entry) return false;
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.unackedTimer) clearTimeout(entry.unackedTimer);
      entry.timer = null;
      entry.unackedTimer = null;
      pending.delete(key);
      entry.resolve({ aborted: true, skipped: true, answers: [], summary: "Client disconnected." });
      return true;
    }

    return {
      maxRounds,
      getRounds,
      canAsk,
      resetRounds,
      createPending,
      getPending,
      ack,
      submitAnswer,
      cancelPending,
      getTranscript,
      recordTranscriptEntry,
    };
  }

  function extractRawAskUserCallsFromGeminiPayload(payloadObj) {
    if (!payloadObj || typeof payloadObj !== "object") return { calls: [], strippedPayload: payloadObj, changed: false, textParts: [] };
    const root = payloadObj.response && typeof payloadObj.response === "object" ? payloadObj.response : payloadObj;
    const candidates = Array.isArray(root.candidates) ? root.candidates : [];
    const calls = [];
    const textParts = [];
    let changed = false;
    let remainingPartCount = 0;

    for (const cand of candidates) {
      const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
      const kept = [];
      for (const part of parts) {
        const fc = part?.functionCall || part?.function_call;
        if (fc && isAskUserToolName(fc.name)) {
          const thoughtSignature = part?.thoughtSignature || part?.thought_signature || undefined;
          const rawName = String(fc.name || "").trim();
          const detectedSource = /^[^:]+:/.test(rawName) ? "mcp" : "tool";
          calls.push({
            id: fc.id || undefined,
            name: ASK_USER_QUESTION_TOOL_NAME,
            source: detectedSource,
            args: fc.args && typeof fc.args === "object" ? fc.args : {},
            ...(thoughtSignature ? { thoughtSignature } : {}),
          });
          changed = true;
          continue;
        }
        if (typeof part?.text === "string" && part.text) {
          textParts.push(part.text);
        }
        kept.push(part);
      }
      if (changed && cand?.content) {
        cand.content.parts = kept;
        if ("finishReason" in cand) delete cand.finishReason;
        if ("finish_reason" in cand) delete cand.finish_reason;
      }
      remainingPartCount += kept.length;
    }
    return {
      calls,
      strippedPayload: changed && remainingPartCount === 0 ? null : payloadObj,
      changed,
      textParts,
    };
  }

  function wrapResWithAskUserQuestionPause(realRes, opts = {}) {
    if (!realRes || typeof realRes !== "object" || typeof opts.onResume !== "function") return realRes;
    const req = opts.req || null;
    const state = opts.state || createQuestionState();
    const conversationId = String(opts.conversationId || "").trim().toLowerCase();
    const modelHint = String(opts.modelHint || "");
    const origReqObj = opts.origReqObj || null;
    const onResume = opts.onResume;

    let statusCode = 200;
    let deferredStatusMessage = undefined;
    let deferredHeaders = null;
    let headersSentToReal = false;
    let isSse = false;
    let isJson = false;
    let sseBuffer = "";
    const jsonChunks = [];
    let jsonBufferBytes = 0;
    let jsonPassthrough = false;
    let accumulatedText = "";
    let detectedCall = null;
    let holdingAskTag = false;
    let heldTagLines = [];
    let pausingOrResuming = false;
    let aborted = false;
    let activePendingId = "";
    let resumeAbortController = null;
    let endedReal = false;

    const cleanupAbortListeners = () => {
      req?.off?.("close", onReqClose);
      req?.off?.("aborted", onClientAbort);
      realRes.off?.("close", onClientAbort);
    };

    const endRealOnce = (chunk, enc, cb) => {
      if (endedReal || realRes.writableEnded || realRes.destroyed) return;
      endedReal = true;
      cleanupAbortListeners();
      if (chunk !== undefined) return realRes.end(chunk, enc, cb);
      return realRes.end();
    };

    const onClientAbort = () => {
      if (endedReal || realRes.writableEnded) return;
      aborted = true;
      cleanupAbortListeners();
      if (activePendingId && typeof state.cancelPending === "function") {
        state.cancelPending(activePendingId);
        activePendingId = "";
      }
      if (resumeAbortController && !resumeAbortController.signal.aborted) {
        try { resumeAbortController.abort(); } catch {}
      }
    };
    const onReqClose = () => {
      // On real Node http.IncomingMessage, 'close' fires after request body finishes reading
      // (complete === true, aborted === false). Only treat as disconnect if incomplete or aborted.
      if (req && req.complete === true && !req.aborted) return;
      onClientAbort();
    };
    req?.on?.("close", onReqClose);
    req?.on?.("aborted", onClientAbort);
    realRes.on?.("close", onClientAbort);

    const hasPartialAskTagStart = (txt) => {
      const lower = String(txt || "").toLowerCase();
      if (lower.includes("<ask_user_question")) return true;
      const openIdx = lower.lastIndexOf("<");
      if (openIdx === -1) return false;
      const tail = lower.slice(openIdx);
      return tail.length < "<ask_user_question>".length && "<ask_user_question>".startsWith(tail);
    };

    const processSseLine = (line) => {
      if (detectedCall) return "";
      if (!line.startsWith("data:")) {
        if (holdingAskTag) {
          heldTagLines.push(`${line}\n`);
          return "";
        }
        return `${line}\n`;
      }
      const rawData = line.slice(5).trim();
      if (!rawData || rawData === "[DONE]") {
        if (holdingAskTag) {
          heldTagLines.push(`${line}\n`);
          return "";
        }
        return `${line}\n`;
      }
      let parsed;
      try {
        parsed = JSON.parse(rawData);
      } catch {
        return `${line}\n`;
      }
      const { calls, strippedPayload, changed, textParts } = extractRawAskUserCallsFromGeminiPayload(parsed);
      if (textParts.length > 0) {
        accumulatedText += textParts.join("");
        if (accumulatedText.length > MAX_ACCUM_TEXT_CHARS) {
          accumulatedText = accumulatedText.slice(-MAX_ACCUM_TEXT_CHARS);
        }
      }
      if (calls.length > 0 && !detectedCall) {
        detectedCall = calls[0];
        holdingAskTag = false;
        heldTagLines = [];
      }
      if (!changed) {
        // Check structured text fallback for toolless providers (Gemini Web / ChatGPT),
        // including multi-chunk streamed <ask_user_question>...</ask_user_question> tags.
        if (!detectedCall && /<ask_user_question>/i.test(accumulatedText) && /<\/ask_user_question>/i.test(accumulatedText)) {
          const textCalls = extractAskUserCalls(accumulatedText);
          if (textCalls.length > 0) {
            detectedCall = textCalls[0];
            holdingAskTag = false;
            heldTagLines = [];
            return "";
          }
        }
        const stillPossibleAskTag =
          !detectedCall &&
          (hasPartialAskTagStart(accumulatedText) ||
            (/<ask_user_question>/i.test(accumulatedText) && !/<\/ask_user_question>/i.test(accumulatedText)));
        if (stillPossibleAskTag) {
          holdingAskTag = true;
          heldTagLines.push(`${line}\n`);
          return "";
        }
        if (holdingAskTag) {
          const flushed = heldTagLines.join("") + `${line}\n`;
          heldTagLines = [];
          holdingAskTag = false;
          return flushed;
        }
        return `${line}\n`;
      }
      if (!strippedPayload) return "";
      return `data: ${JSON.stringify(strippedPayload)}\n`;
    };

    const filterSseChunk = (text) => {
      sseBuffer += text;
      let out = "";
      let nlIdx;
      while ((nlIdx = sseBuffer.indexOf("\n")) !== -1) {
        const line = sseBuffer.slice(0, nlIdx).replace(/\r$/, "");
        sseBuffer = sseBuffer.slice(nlIdx + 1);
        out += processSseLine(line);
      }
      return out;
    };

    let resumeStarted = false;
    let resumeEnded = false;
    const makeResumeResProxy = () =>
      new Proxy(realRes, {
        get(target, prop) {
          if (prop === "writeHead") {
            return (code, statusMessage, hdrsArg) => {
              resumeStarted = true;
              if (headersSentToReal || target.headersSent) return target;
              headersSentToReal = true;
              if (hdrsArg !== undefined) return target.writeHead(code, statusMessage, hdrsArg);
              if (statusMessage !== undefined) return target.writeHead(code, statusMessage);
              return target.writeHead(code);
            };
          }
          if (prop === "write") {
            return (...args) => {
              resumeStarted = true;
              return target.write(...args);
            };
          }
          if (prop === "end") {
            return (chunk, enc, cb) => {
              resumeEnded = true;
              return endRealOnce(chunk, enc, cb);
            };
          }
          const val = target[prop];
          return typeof val === "function" ? val.bind(target) : val;
        },
      });

    const triggerPauseAndResume = async (fc) => {
      if (pausingOrResuming || aborted) return;
      pausingOrResuming = true;
      try {
        const validQuestions = validateQuestions(fc?.args || {});
        let answersPayload;
        if (validQuestions.length === 0) {
          answersPayload = {
            error: "Invalid ask_user_question arguments: provide 1-4 questions with 2-4 options each.",
            answers: [],
          };
        } else if (!state.canAsk(conversationId)) {
          answersPayload = {
            error: `Clarification round cap (${state.maxRounds}) reached. Proceed using your best assumptions.`,
            answers: [],
          };
        } else {
          const pending = state.createPending({
            conversationId,
            questions: validQuestions,
            modelHint,
            source: String(fc?.source || "tool").trim() || "tool",
          });
          if (!pending) {
            answersPayload = {
              error: `Clarification round cap (${state.maxRounds}) reached. Proceed using your best assumptions.`,
              answers: [],
            };
          } else {
            activePendingId = pending.id;
            answersPayload = await pending.promise;
            activePendingId = "";
            if (aborted || answersPayload?.aborted || realRes.destroyed || realRes.writableEnded) {
              return;
            }
          }
        }
        const normalizedFc = {
          ...(fc?.id ? { id: fc.id } : {}),
          ...(fc?.thoughtSignature ? { thoughtSignature: fc.thoughtSignature } : {}),
          name: ASK_USER_QUESTION_TOOL_NAME,
          args: { questions: validQuestions.length > 0 ? validQuestions : fc?.args?.questions || [] },
        };
        const resumedReqObj = buildResumedGeminiRequest(origReqObj, normalizedFc, answersPayload);
        const resumeRes = makeResumeResProxy();
        resumeAbortController = typeof AbortController === "function" ? new AbortController() : null;
        if (aborted && resumeAbortController) resumeAbortController.abort();
        await onResume(resumedReqObj, resumeRes, { signal: resumeAbortController?.signal || null });
        if (!resumeStarted && !resumeEnded) {
          endRealOnce();
        }
      } catch (err) {
        try {
          require("./learningLoop.js").recordFailureLesson({
            signal: "ask_user_sse_resume_error",
            toolName: ASK_USER_QUESTION_TOOL_NAME,
            errorClass: err?.name || "Error",
            message: err?.message || "SSE resume failed",
            filePath: "patches/antigravity/askUserQuestion.js",
          });
        } catch {}
        endRealOnce();
      } finally {
        resumeAbortController = null;
        cleanupAbortListeners();
      }
    };

    return new Proxy(realRes, {
      get(target, prop) {
        if (prop === "writeHead") {
          return (code, statusMessage, hdrsArg) => {
            statusCode = Number(code) || 200;
            const hdrs =
              hdrsArg && typeof hdrsArg === "object"
                ? hdrsArg
                : statusMessage && typeof statusMessage === "object"
                  ? statusMessage
                  : {};
            for (const [k, v] of Object.entries(hdrs)) {
              if (String(k).toLowerCase() === "content-type") {
                const ct = String(v || "").toLowerCase();
                if (ct.includes("text/event-stream")) isSse = true;
                else if (ct.includes("application/json")) isJson = true;
              }
            }
            if (isJson && statusCode === 200) {
              // Defer JSON headers until end() in case we pause and resume.
              deferredStatusMessage = typeof statusMessage === "string" ? statusMessage : undefined;
              deferredHeaders = { ...hdrs };
              return target;
            }
            headersSentToReal = true;
            if (hdrsArg !== undefined) return target.writeHead(code, statusMessage, hdrsArg);
            if (statusMessage !== undefined) return target.writeHead(code, statusMessage);
            return target.writeHead(code);
          };
        }
        if (prop === "write") {
          return (chunk, enc, cb) => {
            if (statusCode !== 200 || chunk == null) {
              return target.write(chunk, enc, cb);
            }
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof enc === "string" ? enc : "utf8");
            if (isSse) {
              const filtered = filterSseChunk(buf.toString("utf8"));
              if (!filtered) {
                const doneCb = typeof enc === "function" ? enc : cb;
                if (typeof doneCb === "function") doneCb();
                return true;
              }
              return target.write(filtered, "utf8", cb);
            }
            if (isJson && !jsonPassthrough) {
              jsonBufferBytes += buf.length;
              if (jsonBufferBytes > MAX_JSON_BUFFER_BYTES) {
                jsonPassthrough = true;
                if (!headersSentToReal && !target.headersSent) {
                  headersSentToReal = true;
                  target.writeHead(200, { "Content-Type": "application/json" });
                }
                for (const prev of jsonChunks) target.write(prev);
                jsonChunks.length = 0;
                return target.write(buf, cb);
              }
              jsonChunks.push(buf);
              return true;
            }
            return target.write(chunk, enc, cb);
          };
        }
        if (prop === "end") {
          return (chunk, enc, cb) => {
            if (statusCode !== 200) {
              cleanupAbortListeners();
              return endRealOnce(chunk, enc, cb);
            }
            if (chunk != null && typeof chunk !== "function") {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof enc === "string" ? enc : "utf8");
              if (isSse) {
                const filtered = filterSseChunk(buf.toString("utf8"));
                if (filtered) target.write(filtered, "utf8");
              } else if (isJson) {
                jsonChunks.push(buf);
              } else {
                return endRealOnce(chunk, enc, cb);
              }
            }
            if (statusCode === 200 && isSse && sseBuffer.trim()) {
              const tail = processSseLine(sseBuffer.replace(/\r$/, ""));
              sseBuffer = "";
              if (tail) target.write(tail, "utf8");
            }
            if (statusCode === 200 && !isSse && isJson && !jsonPassthrough) {
              const rawBuf = jsonChunks.length === 0 ? Buffer.alloc(0) : jsonChunks.length === 1 ? jsonChunks[0] : Buffer.concat(jsonChunks);
              if (rawBuf.length > 0) {
                try {
                  const parsed = JSON.parse(rawBuf.toString("utf8"));
                  const { calls, textParts } = extractRawAskUserCallsFromGeminiPayload(parsed);
                  if (calls.length > 0) {
                    detectedCall = calls[0];
                  } else if (textParts.length > 0) {
                    const textCalls = extractAskUserCalls(textParts.join(""));
                    if (textCalls.length > 0) detectedCall = textCalls[0];
                  }
                } catch {}
              }
              if (!detectedCall) {
                if (!headersSentToReal && !target.headersSent) {
                  headersSentToReal = true;
                  const replayHdrs = deferredHeaders || { "Content-Type": "application/json" };
                  if (deferredStatusMessage !== undefined) target.writeHead(statusCode, deferredStatusMessage, replayHdrs);
                  else target.writeHead(statusCode, replayHdrs);
                }
                return endRealOnce(rawBuf);
              }
            }
            if (detectedCall) {
              void triggerPauseAndResume(detectedCall);
              return target;
            }
            if (heldTagLines.length > 0) {
              const flushed = heldTagLines.join("");
              heldTagLines = [];
              holdingAskTag = false;
              if (flushed) target.write(flushed, "utf8");
            }
            cleanupAbortListeners();
            return endRealOnce();
          };
        }
        const val = target[prop];
        return typeof val === "function" ? val.bind(target) : val;
      },
    });
  }

  // ---- Renderer UI half (flyout picker using live.js/live.css conventions) ----
  let activePickerEl = null;
  let activePickerConversationId = "";
  let activePickerCleanup = null;
  let pollTimer = null;
  let pollNavCleanup = null;
  let pollInFlight = false;
  let pollGeneration = 0;
  const completedQuestionIds =
    typeof window !== "undefined" && window.__agyAskUserCompletedIds instanceof Set
      ? window.__agyAskUserCompletedIds
      : new Set();
  if (typeof window !== "undefined") {
    try { window.__agyAskUserCompletedIds = completedQuestionIds; } catch {}
  }

  function markCompletedQuestionId(id) {
    if (!id) return;
    completedQuestionIds.add(id);
    if (completedQuestionIds.size > 200) {
      const oldest = completedQuestionIds.values().next().value;
      if (oldest !== undefined) completedQuestionIds.delete(oldest);
    }
  }

  function normPickerConvId(cid) {
    return String(cid || "").trim().toLowerCase();
  }

  function closeAskUserQuestionPicker() {
    if (typeof activePickerCleanup === "function") {
      try { activePickerCleanup(); } catch {}
      activePickerCleanup = null;
    }
    if (activePickerEl) {
      try { activePickerEl.remove(); } catch {}
      activePickerEl = null;
    }
    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
      try {
        for (const stale of document.querySelectorAll('[data-agy-ask-user-picker="1"]')) {
          stale?.remove?.();
        }
        for (const staleTip of document.querySelectorAll('[data-agy-clarify-tooltip="1"]')) {
          staleTip?.remove?.();
        }
      } catch {}
    }
    activePickerConversationId = "";
  }

  function openAskUserQuestionPicker({ id = "", conversationId = "", questions = [], onSubmit, onSkip, anchorEl = null, initialIdx = 0, initialAnswers = null, errorMessage = "" } = {}) {
    if (typeof document === "undefined") return null;
    const valid = validateQuestions(questions);
    if (valid.length === 0) return null;
    closeAskUserQuestionPicker();

    const convIdNorm = normPickerConvId(conversationId);
    const answers = Object.create(null);
    const defaultAnswers = Object.create(null);
    for (const q of valid) {
      const rec = q.options.find((o) => o.recommended) || q.options[0];
      if (rec) {
        const def = q.multiSelect
          ? { kind: "preset", value: [rec.label] }
          : { kind: "preset", value: rec.label };
        answers[q.id] = def;
        defaultAnswers[q.id] = def;
      }
      if (initialAnswers && typeof initialAnswers === "object" && Object.prototype.hasOwnProperty.call(initialAnswers, q.id)) {
        answers[q.id] = initialAnswers[q.id];
      }
    }

    let currentIdx = Math.max(0, Math.min(valid.length - 1, Math.floor(Number(initialIdx) || 0)));
    const pop = document.createElement("div");
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Clarifying questions");
    pop.setAttribute("data-agy-own", "1");
    pop.setAttribute("data-agy-ask-user-picker", "1");
    pop.setAttribute("data-question-request-id", String(id || ""));
    if (convIdNorm) {
      pop.setAttribute("data-question-conversation-id", convIdNorm);
    }
    pop.className =
      "agy-overlay surface-glass bg-card text-foreground rounded-[10px] border border-border shadow-md outline-none flex flex-col p-3 gap-2 agy-ask-user-picker";
    pop.style.position = "fixed";
    pop.style.left = "50%";
    pop.style.bottom = "92px";
    pop.style.transform = "translateX(-50%)";
    pop.style.zIndex = "2147482050";
    pop.style.visibility = "visible";
    pop.style.opacity = "1";
    pop.style.pointerEvents = "auto";

    const optionButtons = [];
    let submitted = false;

    const mountParent = document.body || anchorEl?.parentNode || null;
    const tooltipEl = document.createElement("div");
    tooltipEl.setAttribute("role", "tooltip");
    tooltipEl.setAttribute("data-agy-own", "1");
    tooltipEl.setAttribute("data-agy-clarify-tooltip", "1");
    tooltipEl.className = "agy-clarify-question-tooltip";
    tooltipEl.style.position = "fixed";
    tooltipEl.style.display = "none";
    tooltipEl.style.pointerEvents = "none";
    tooltipEl.style.zIndex = "2147482060";
    tooltipEl.style.maxWidth = "min(440px, calc(100vw - 24px))";
    tooltipEl.style.padding = "8px 10px";
    tooltipEl.style.borderRadius = "10px";
    tooltipEl.style.border = "1px solid rgba(255, 255, 255, 0.14)";
    tooltipEl.style.background = "var(--agy-theme-card, rgba(20, 20, 24, 0.96))";
    tooltipEl.style.color = "var(--agy-theme-foreground, #f4f4f5)";
    tooltipEl.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.45)";
    tooltipEl.style.fontFamily = "inherit";
    tooltipEl.style.fontSize = "13px";
    tooltipEl.style.lineHeight = "1.45";
    tooltipEl.style.whiteSpace = "pre-wrap";
    tooltipEl.style.wordBreak = "break-word";
    tooltipEl.style.left = "0px";
    tooltipEl.style.top = "0px";

    const hideTooltip = () => {
      tooltipEl.style.display = "none";
    };

    const positionTooltip = (ev, targetEl) => {
      const vw =
        typeof window !== "undefined" && Number.isFinite(window.innerWidth) && window.innerWidth > 0
          ? window.innerWidth
          : 1280;
      const vh =
        typeof window !== "undefined" && Number.isFinite(window.innerHeight) && window.innerHeight > 0
          ? window.innerHeight
          : 720;
      let anchorX = 16;
      let anchorY = 16;
      if (ev && Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY)) {
        anchorX = ev.clientX;
        anchorY = ev.clientY;
      } else if (targetEl && typeof targetEl.getBoundingClientRect === "function") {
        const rect = targetEl.getBoundingClientRect();
        if (rect && Number.isFinite(rect.left) && Number.isFinite(rect.top)) {
          anchorX = rect.left + 12;
          anchorY = Number.isFinite(rect.bottom) ? rect.bottom : rect.top + 28;
        }
      }
      const offset = 14;
      const margin = 8;
      let tipW = 360;
      let tipH = 80;
      if (typeof tooltipEl.getBoundingClientRect === "function") {
        const tr = tooltipEl.getBoundingClientRect();
        if (tr && Number.isFinite(tr.width) && tr.width > 0) tipW = tr.width;
        if (tr && Number.isFinite(tr.height) && tr.height > 0) tipH = tr.height;
      }
      let left = anchorX + offset;
      let top = anchorY + offset;
      if (left + tipW + margin > vw) {
        left = Math.max(margin, vw - tipW - margin);
      }
      if (top + tipH + margin > vh) {
        top = Math.max(margin, anchorY - tipH - offset);
      }
      tooltipEl.style.left = `${Math.round(left)}px`;
      tooltipEl.style.top = `${Math.round(top)}px`;
    };

    const showTooltip = (text, ev, targetEl) => {
      const full = String(text || "");
      if (!full) {
        hideTooltip();
        return;
      }
      tooltipEl.textContent = full;
      tooltipEl.style.display = "block";
      if (!tooltipEl.parentNode) {
        mountParent?.appendChild?.(tooltipEl);
      }
      positionTooltip(ev, targetEl);
    };

    const finishSubmit = () => {
      if (submitted) return;
      submitted = true;
      // Mark completed BEFORE closing so no poll tick can race-reopen while POST is in flight.
      markCompletedQuestionId(id);
      const ansEntry = createTranscriptEntry({
        kind: ANSWER_ENTRY_KIND,
        id,
        conversationId: convIdNorm,
        questions: valid,
        answers,
        skipped: false,
      });
      persistTranscriptEntry(ansEntry);
      appendTranscriptEntryToDom(ansEntry);
      closeAskUserQuestionPicker();
      if (typeof onSubmit === "function") {
        onSubmit({ id, answers, skipped: false, currentIdx, formatted: formatAnswersForModel(valid, answers, { skipped: false }) });
      }
    };

    const finishSkip = () => {
      if (submitted) return;
      submitted = true;
      markCompletedQuestionId(id);
      const skipEntry = createTranscriptEntry({
        kind: ANSWER_ENTRY_KIND,
        id,
        conversationId: convIdNorm,
        questions: valid,
        answers: {},
        skipped: true,
      });
      persistTranscriptEntry(skipEntry);
      appendTranscriptEntryToDom(skipEntry);
      closeAskUserQuestionPicker();
      if (typeof onSkip === "function") {
        onSkip({ id, answers: {}, skipped: true, formatted: formatAnswersForModel(valid, {}, { skipped: true }) });
      }
    };

    const renderBody = () => {
      hideTooltip();
      optionButtons.length = 0;
      if (Array.isArray(pop.children)) {
        while (pop.children.length > 0) {
          pop.children[0].remove?.();
        }
      } else {
        pop.textContent = "";
      }

      const q = valid[currentIdx];
      const headerRow = document.createElement("div");
      headerRow.className = "flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = valid.length > 1 ? `${q.header} (${currentIdx + 1}/${valid.length})` : q.header;
      headerRow.appendChild(titleSpan);
      pop.appendChild(headerRow);

      const qText = document.createElement("div");
      qText.className = "text-sm font-medium text-foreground";
      qText.textContent = q.question;
      pop.appendChild(qText);

      const curAns = answers[q.id] || { kind: "preset", value: q.multiSelect ? [] : "" };
      const listEl = document.createElement("div");
      listEl.className = "flex flex-col gap-1";
      let customInput = null;
      let submitBtn = null;
      const updateSubmitButtonLabel = () => {
        if (!submitBtn) return;
        const hasCustom = Boolean(String(customInput?.value || "").trim());
        if (hasCustom) {
          submitBtn.textContent = currentIdx + 1 < valid.length ? "Submit answer & next" : "Submit answer";
        } else {
          submitBtn.textContent = currentIdx + 1 < valid.length ? "Next" : (errorMessage ? "Retry" : "Continue");
        }
      };

      for (let i = 0; i < q.options.length; i += 1) {
        const opt = q.options[i];
        const isSelected =
          curAns.kind === "preset" &&
          (q.multiSelect
            ? Array.isArray(curAns.value) && curAns.value.includes(opt.label)
            : curAns.value === opt.label);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "menuitem");
        btn.setAttribute("data-agy-clarify-option", "1");
        btn.setAttribute("data-option-index", String(i));
        btn.setAttribute("aria-selected", isSelected ? "true" : "false");
        btn.className =
          "agy-overlay-item agy-clarify-option w-full text-left rounded-md px-2 py-1.5 flex items-center justify-between gap-2 cursor-pointer" +
          (isSelected ? " bg-secondary text-foreground" : " text-secondary-foreground");

        const leftWrap = document.createElement("div");
        leftWrap.className = "flex flex-col min-w-0";
        const lbl = document.createElement("span");
        lbl.className = "text-sm font-medium truncate";
        lbl.textContent = `${i + 1}. ${opt.label}`;
        leftWrap.appendChild(lbl);
        if (opt.description) {
          const desc = document.createElement("span");
          desc.className = "text-xs opacity-70 truncate";
          desc.textContent = opt.description;
          leftWrap.appendChild(desc);
        }
        btn.appendChild(leftWrap);

        if (opt.recommended) {
          const badge = document.createElement("span");
          badge.setAttribute("data-agy-clarify-rec-badge", "1");
          badge.className = "agy-clarify-rec-badge shrink-0 text-xs px-1.5 py-0.5 rounded-full";
          badge.textContent = "Recommended";
          btn.appendChild(badge);
        }

        const onOptionEnter = (ev) => showTooltip(q.fullQuestion || q.question, ev, btn);
        const onOptionMove = (ev) => {
          if (tooltipEl.style.display !== "none") positionTooltip(ev, btn);
        };
        const onOptionLeave = () => hideTooltip();
        btn.addEventListener("mouseenter", onOptionEnter);
        btn.addEventListener("mousemove", onOptionMove);
        btn.addEventListener("mouseleave", onOptionLeave);

        btn.addEventListener("click", (ev) => {
          ev?.preventDefault?.();
          ev?.stopPropagation?.();
          // Do not let a preset click silently overwrite non-empty typed custom text.
          const typedCustom = String(customInput?.value || "").trim();
          if (typedCustom) {
            answers[q.id] = { kind: "custom", value: typedCustom };
            updateSubmitButtonLabel();
            customInput?.focus?.();
            return;
          }
          if (q.multiSelect) {
            const prev = curAns.kind === "preset" && Array.isArray(curAns.value) ? [...curAns.value] : [];
            const idx = prev.indexOf(opt.label);
            if (idx >= 0) prev.splice(idx, 1);
            else prev.push(opt.label);
            answers[q.id] = { kind: "preset", value: prev };
            renderBody();
            optionButtons[i]?.focus?.();
            return;
          }
          // Defense-in-depth: never auto-submit a synthetic "Other"/"Custom" label; focus the free-text input instead.
          if (isSyntheticCustomOption(opt.label)) {
            customInput?.focus?.();
            return;
          }
          answers[q.id] = { kind: "preset", value: opt.label };
          if (currentIdx + 1 < valid.length) {
            currentIdx += 1;
            renderBody();
            optionButtons[0]?.focus?.();
          } else {
            finishSubmit();
          }
        });

        optionButtons.push(btn);
        listEl.appendChild(btn);
      }
      pop.appendChild(listEl);

      // Custom free-text answer input (always available).
      customInput = document.createElement("input");
      customInput.type = "text";
      customInput.setAttribute("data-agy-clarify-custom-input", "1");
      customInput.placeholder = "Or type a custom answer...";
      customInput.className = "agy-clarify-custom-input w-full rounded-md border border-border px-2 py-1 text-sm";
      customInput.value = curAns.kind === "custom" ? String(curAns.value || "") : "";
      customInput.addEventListener("input", () => {
        const val = String(customInput.value || "").trim();
        if (val) {
          answers[q.id] = { kind: "custom", value: val };
        } else if (defaultAnswers[q.id]) {
          answers[q.id] = defaultAnswers[q.id];
        } else {
          delete answers[q.id];
        }
        updateSubmitButtonLabel();
      });
      customInput.addEventListener("keydown", (ev) => {
        if (ev?.key === "Enter") {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          const val = String(customInput.value || "").trim();
          if (val) answers[q.id] = { kind: "custom", value: val };
          // Save the current question's custom text before moving on; on the final question submit immediately.
          if (currentIdx + 1 < valid.length) {
            currentIdx += 1;
            renderBody();
          } else {
            finishSubmit();
          }
        } else if (ev?.key === "Escape") {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          finishSkip();
        }
      });
      pop.appendChild(customInput);

      if (errorMessage) {
        const errEl = document.createElement("div");
        errEl.setAttribute("data-agy-clarify-error", "1");
        errEl.className = "text-xs text-red-400 font-medium";
        errEl.textContent = String(errorMessage);
        pop.appendChild(errEl);
      }

      // Footer actions.
      const footer = document.createElement("div");
      footer.className = "flex items-center justify-between gap-2 pt-1";
      const skipBtn = document.createElement("button");
      skipBtn.type = "button";
      skipBtn.setAttribute("data-agy-clarify-skip", "1");
      skipBtn.className = "agy-overlay-item text-xs px-2 py-1 rounded-md cursor-pointer opacity-80";
      skipBtn.textContent = "Skip (Esc)";
      skipBtn.addEventListener("click", (ev) => {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
        finishSkip();
      });
      footer.appendChild(skipBtn);

      submitBtn = document.createElement("button");
      submitBtn.type = "button";
      submitBtn.setAttribute("data-agy-clarify-submit", "1");
      submitBtn.className = "agy-btn-primary text-xs px-3 py-1 rounded-md cursor-pointer font-medium";
      updateSubmitButtonLabel();
      submitBtn.addEventListener("click", (ev) => {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
        const val = String(customInput.value || "").trim();
        if (val) answers[q.id] = { kind: "custom", value: val };
        if (currentIdx + 1 < valid.length) {
          currentIdx += 1;
          renderBody();
        } else {
          finishSubmit();
        }
      });
      footer.appendChild(submitBtn);
      pop.appendChild(footer);
    };

    const onKeyDown = (ev) => {
      if (!ev) return;
      if (ev.key === "Escape") {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        finishSkip();
        return;
      }
      const activeTag = String(document.activeElement?.tagName || "").toUpperCase();
      if (/^[1-4]$/.test(String(ev.key || "")) && activeTag !== "INPUT" && activeTag !== "TEXTAREA") {
        const idx = Number(ev.key) - 1;
        if (idx >= 0 && idx < optionButtons.length) {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          optionButtons[idx]?.click?.();
        }
        return;
      }
      if (ev.key === "Enter" && optionButtons.includes(document.activeElement)) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        if (currentIdx + 1 < valid.length) {
          currentIdx += 1;
          renderBody();
          optionButtons[0]?.focus?.();
        } else {
          finishSubmit();
        }
        return;
      }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        if (optionButtons.length === 0) return;
        const activeIdx = optionButtons.indexOf(document.activeElement);
        const delta = ev.key === "ArrowDown" ? 1 : -1;
        const nextIdx = activeIdx < 0 ? 0 : (activeIdx + delta + optionButtons.length) % optionButtons.length;
        ev.preventDefault?.();
        optionButtons[nextIdx]?.focus?.();
      }
    };

    renderBody();
    const qEntry = createTranscriptEntry({
      kind: QUESTION_ENTRY_KIND,
      id,
      conversationId: convIdNorm,
      questions: valid,
    });
    persistTranscriptEntry(qEntry);
    appendTranscriptEntryToDom(qEntry);
    mountParent?.appendChild?.(pop);
    document.addEventListener?.("keydown", onKeyDown, true);
    activePickerEl = pop;
    activePickerConversationId = convIdNorm;
    activePickerCleanup = () => {
      document.removeEventListener?.("keydown", onKeyDown, true);
      hideTooltip();
      try { tooltipEl.remove?.(); } catch {}
    };
    return pop;
  }

  function startAskUserPolling({ apiFetch, fetchImpl, getConversationId, intervalMs = 650 } = {}) {
    if (pollTimer || typeof window === "undefined") return;
    const useApiFetch = typeof apiFetch === "function" ? apiFetch : null;
    const doFetch = fetchImpl || (typeof window.fetch === "function" ? window.fetch.bind(window) : null);
    if (!useApiFetch && !doFetch) return;
    const resolveBase = () => {
      if (typeof window.__agyPersonaProxyBase === "string" && window.__agyPersonaProxyBase.trim()) {
        return window.__agyPersonaProxyBase.trim().replace(/\/+$/, "");
      }
      const port = Number(window.__agyDiscoveredProxyPort || 0);
      return port > 0 ? `http://127.0.0.1:${port}` : "";
    };
    let authFailureWarned = false;
    const requestJson = async (apiPath, { method = "GET", body = null } = {}) => {
      if (useApiFetch) {
        try {
          const out = await useApiFetch(apiPath, body ? { method, body } : { method });
          authFailureWarned = false;
          return out;
        } catch (err) {
          const msg = String(err?.message || err || "");
          if (/HTTP (401|403)\b/i.test(msg) && !authFailureWarned) {
            authFailureWarned = true;
            try { console.warn("[AskUserQuestion] Proxy request rejected:", msg); } catch {}
          }
          throw err;
        }
      }
      const headers = {};
      if (body) headers["Content-Type"] = "application/json";
      const authToken =
        typeof window !== "undefined" && typeof window.__agyAskUserAuthToken === "string"
          ? window.__agyAskUserAuthToken.trim()
          : "";
      if (authToken) {
        headers["x-agy-ask-user-token"] = authToken;
      }
      const resp = await doFetch(`${resolveBase()}${apiPath}`, {
        method,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (resp && (resp.status === 401 || resp.status === 403)) {
        if (!authFailureWarned) {
          authFailureWarned = true;
          try {
            console.warn(`[AskUserQuestion] Fallback fetch rejected with HTTP ${resp.status} for ${apiPath} (missing or stale auth token)`);
          } catch {}
        }
        return null;
      }
      if (!resp?.ok) return null;
      authFailureWarned = false;
      return resp.json().catch(() => null);
    };
    const getActiveCid = () =>
      normPickerConvId(typeof getConversationId === "function" ? getConversationId() : "");
    const dismissIfConversationChanged = (activeCid) => {
      if (!activePickerEl) return;
      if (activePickerEl.isConnected === false) {
        closeAskUserQuestionPicker();
        return;
      }
      // Treat a transient empty activeCid (e.g. during a React re-render) as unknown, NOT a chat change,
      // so an open picker is never torn down mid-flow and reset to Q1.
      if (!activeCid) return;
      if (activePickerConversationId && activePickerConversationId !== activeCid) {
        closeAskUserQuestionPicker();
      }
    };
    pollGeneration += 1;
    const myGen = pollGeneration;
    let lastHydratedCid = "";
    const hydrateIfNeeded = (cid, force = false) => {
      if (!cid) return;
      if (force || cid !== lastHydratedCid) {
        lastHydratedCid = cid;
        try { hydrateTranscriptEntries(cid); } catch {}
      }
    };
    hydrateIfNeeded(getActiveCid(), true);
    const pollOnce = async () => {
      if (myGen !== pollGeneration || !pollTimer) return;
      const activeCid = getActiveCid();
      dismissIfConversationChanged(activeCid);
      hydrateIfNeeded(activeCid);
      if (!activeCid || activePickerEl || pollInFlight) return;
      pollInFlight = true;
      try {
        const qs = `?conversationId=${encodeURIComponent(activeCid)}`;
        const data = await requestJson(`/_agy/ask-user/pending${qs}`, { method: "GET" });
        // Re-check generation, polling active state, and active conversation after async fetch.
        const currentCid = getActiveCid();
        if (myGen !== pollGeneration || !pollTimer || !currentCid || currentCid !== activeCid || activePickerEl) return;
        const list = Array.isArray(data?.pending) ? data.pending : [];
        let persistedEntries = null;
        const hasPersistedAnswer = (cid, qid) => {
          if (!cid || !qid) return false;
          if (persistedEntries === null) {
            try { persistedEntries = loadTranscriptEntries(cid); } catch { persistedEntries = []; }
          }
          return Array.isArray(persistedEntries) && persistedEntries.some((e) => e && e.id === qid && e.kind === ANSWER_ENTRY_KIND);
        };
        const next = list.find((item) => {
          if (!item || !item.id || completedQuestionIds.has(item.id)) return false;
          const itemCid = normPickerConvId(item.conversationId);
          if (!itemCid || itemCid !== currentCid) return false;
          if (hasPersistedAnswer(currentCid, item.id)) {
            markCompletedQuestionId(item.id);
            return false;
          }
          return true;
        });
        if (!next) return;
        const anchor = document.querySelector?.(".surface-composer-card, [data-agy-role='composer']") || null;
        const openForItem = ({ initialIdx = 0, initialAnswers = null, errorMessage = "" } = {}) =>
          openAskUserQuestionPicker({
            id: next.id,
            conversationId: next.conversationId || currentCid,
            questions: next.questions,
            anchorEl: anchor,
            initialIdx,
            initialAnswers,
            errorMessage,
            onSubmit: async ({ id, answers, currentIdx }) => {
              markCompletedQuestionId(id);
              const payload = { id, answers, skipped: false };
              const tryPost = async () => {
                try {
                  const r = await requestJson("/_agy/ask-user/answer", { method: "POST", body: payload });
                  if (r && r.ok !== false) return "ok";
                  if (r && /not found|expired/i.test(String(r.error || ""))) return "gone";
                  return "transient";
                } catch (err) {
                  const msg = String(err?.message || err || "");
                  if (/\b(404|410)\b|not found|expired/i.test(msg)) return "gone";
                  return "transient";
                }
              };
              const first = await tryPost();
              if (first === "ok" || first === "gone") return;
              // Single background backoff retry on transient failure before surfacing same-index retry UI.
              await new Promise((r) => {
                const t = setTimeout(r, 150);
                if (typeof t.unref === "function") t.unref();
              });
              const second = await tryPost();
              if (second === "ok" || second === "gone") return;
              // Preserve currentIdx + answers and show Retry affordance (never wrap back to Q1 and never strand).
              if (myGen === pollGeneration && getActiveCid() === normPickerConvId(next.conversationId || currentCid)) {
                openForItem({
                  initialIdx: currentIdx,
                  initialAnswers: answers,
                  errorMessage: "Failed to submit answer. Click Retry to try again.",
                });
              }
            },
            onSkip: async ({ id }) => {
              markCompletedQuestionId(id);
              try {
                await requestJson("/_agy/ask-user/answer", { method: "POST", body: { id, answers: {}, skipped: true } });
              } catch {}
            },
          });
        const opened = openForItem();
        // Ack ONLY after the picker DOM is actually mounted and visible.
        if (opened && !next.acked) {
          void requestJson("/_agy/ask-user/ack", {
            method: "POST",
            body: { id: next.id },
          }).catch(() => {});
        }
      } catch {} finally {
        pollInFlight = false;
      }
    };
    const onRouteChange = () => {
      const cid = getActiveCid();
      dismissIfConversationChanged(cid);
      hydrateIfNeeded(cid, true);
      void pollOnce();
    };
    if (typeof window.addEventListener === "function") {
      window.addEventListener("agy:route-change", onRouteChange);
      window.addEventListener("popstate", onRouteChange);
      window.addEventListener("hashchange", onRouteChange);
      pollNavCleanup = () => {
        window.removeEventListener?.("agy:route-change", onRouteChange);
        window.removeEventListener?.("popstate", onRouteChange);
        window.removeEventListener?.("hashchange", onRouteChange);
      };
    }
    pollTimer = setInterval(pollOnce, Math.max(150, Number(intervalMs) || 650));
    if (typeof pollTimer.unref === "function") pollTimer.unref();
    void pollOnce();
  }

  function stopAskUserPolling() {
    pollGeneration += 1;
    pollInFlight = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (typeof pollNavCleanup === "function") {
      try { pollNavCleanup(); } catch {}
      pollNavCleanup = null;
    }
    closeAskUserQuestionPicker();
  }

  return {
    ASK_USER_QUESTION_TOOL_NAME,
    PROTOCOL_MARKER,
    QUESTION_ENTRY_KIND,
    ANSWER_ENTRY_KIND,
    AGENT_QUESTION_MARKER,
    USER_ANSWER_MARKER,
    DEFAULT_MAX_ROUNDS,
    HARD_MAX_ROUNDS,
    DEFAULT_PENDING_TIMEOUT_MS,
    DEFAULT_UNACKED_TIMEOUT_MS,
    DEFAULT_MAX_UNACKED_LIFETIME_MS,
    ASK_USER_QUESTION_PROMPT_BLOCK,
    buildToolDeclaration,
    validateQuestions,
    extractAskUserCalls,
    isAskUserToolName,
    extractAskUserFunctionCallsFromGeminiPayload,
    formatAnswersForModel,
    formatQuestionPromptBlock,
    formatAnswerPromptBlock,
    classifyTranscriptMessage,
    createTranscriptEntry,
    loadTranscriptEntries,
    persistTranscriptEntry,
    renderTranscriptEntryElement,
    appendTranscriptEntryToDom,
    hydrateTranscriptEntries,
    buildResumedGeminiRequest,
    appendAskUserDiagnostic,
    appendAskUserPromptText,
    injectAskUserQuestionIntoGeminiRequest,
    createQuestionState,
    extractRawAskUserCallsFromGeminiPayload,
    wrapResWithAskUserQuestionPause,
    openAskUserQuestionPicker,
    closeAskUserQuestionPicker,
    startAskUserPolling,
    stopAskUserPolling,
  };
});
