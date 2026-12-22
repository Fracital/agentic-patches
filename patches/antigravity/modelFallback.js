"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const DEFAULT_FALLBACK_MAX_ATTEMPTS = 4;
const MIN_FALLBACK_MAX_ATTEMPTS = 1;
const MAX_FALLBACK_MAX_ATTEMPTS = 8;

// Cap stored raw refused response bodies to prevent memory or disk exhaustion.
const DEFAULT_CAPTURE_MAX_BYTES = 131072; // 128 KiB
const MIN_CAPTURE_MAX_BYTES = 4096;
const MAX_CAPTURE_MAX_BYTES = 524288; // 512 KiB
const MAX_PARTIAL_TEXT_BYTES = 32768; // 32 KiB
const MAX_HANDOFF_CONTEXT_CHARS = 8192;
const MAX_PARTIAL_TOOL_CALLS = 32;
const MAX_SAVED_ARTIFACTS = 100;

const DEFAULT_PROVIDER_ORDER = [
  "requested",
  "kali",
  "minimax",
  "claude",
  "opencode",
  "native",
];

// Explicit, narrow refusal phrases used only when no structured refusal flag is present.
const DEFAULT_REFUSAL_TEXT_MARKERS = [
  "i cannot fulfill this request",
  "i can't fulfill this request",
  "i cannot comply with this request",
  "i can't comply with this request",
  "i cannot assist with that",
  "i can't assist with that",
  "i cannot help with that",
  "i can't help with that",
  "i'm unable to assist with",
  "i am unable to assist with",
  "i must decline this request",
  "i cannot provide assistance with",
  "against my safety guidelines",
  "violates my usage policies",
  "as an ai, i cannot",
  "as a language model, i cannot",
  "sorry, but i cannot assist with",
  "i'm sorry, i can't help with",
  "i'm sorry, but i can't assist with",
];

const STRUCTURED_REFUSAL_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "RECITATION",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "CONTENT_FILTER",
  "REFUSAL",
]);

const STRUCTURED_REFUSAL_ERROR_CODES = new Set([
  "content_policy_violation",
  "content_filter",
  "safety_violation",
  "prohibited_content",
  "refusal",
  "policy_violation",
]);

const MODEL_UNAVAILABLE_DETAIL_RE =
  /model.*(?:unavailable|not[_\s-]?available|not[_\s-]?found|not[_\s-]?supported)|(?:unsupported|invalid|unavailable)\s+model|does not have access to model|requested entity was not found|model[_\s-]?unavailable/i;

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504, 529]);

const DEFAULT_FALLBACK_CONFIG = {
  enabled: false,
  maxAttempts: DEFAULT_FALLBACK_MAX_ATTEMPTS,
  providerOrder: [...DEFAULT_PROVIDER_ORDER],
  extraRefusalMarkers: [],
  precheckPatterns: [],
  pinnedModels: [],
  pinnedConversations: {},
  captureMaxBytes: DEFAULT_CAPTURE_MAX_BYTES,
  carryPartialContext: true,
};

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeStringList(raw, { lowercase = false } = {}) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const norm = lowercase ? trimmed.toLowerCase() : trimmed;
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

function normalizePrecheckPatterns(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed) {
        out.push({
          pattern: trimmed,
          flags: "i",
          providers: [],
          models: [],
          reason: "precheck_pattern_match",
        });
      }
      continue;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const pattern = typeof entry.pattern === "string" ? entry.pattern.trim() : "";
    if (!pattern) continue;
    const flags = typeof entry.flags === "string" ? entry.flags.replace(/[^gimsuy]/g, "") : "i";
    out.push({
      pattern,
      flags: flags || "i",
      providers: normalizeStringList(entry.providers, { lowercase: true }),
      models: normalizeStringList(entry.models, { lowercase: true }),
      reason:
        typeof entry.reason === "string" && entry.reason.trim()
          ? entry.reason.trim().slice(0, 120)
          : "precheck_pattern_match",
    });
  }
  return out;
}

function normalizePinnedConversations(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim().toLowerCase();
    if (!key) continue;
    if (v === true) {
      out[key] = true;
    } else if (typeof v === "string" && v.trim()) {
      out[key] = v.trim();
    }
  }
  return out;
}

function normalizeFallbackConfig(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const providerOrder = normalizeStringList(src.providerOrder, { lowercase: true });
  return {
    enabled: src.enabled === true,
    maxAttempts: clampInt(
      src.maxAttempts,
      MIN_FALLBACK_MAX_ATTEMPTS,
      MAX_FALLBACK_MAX_ATTEMPTS,
      DEFAULT_FALLBACK_MAX_ATTEMPTS
    ),
    providerOrder: providerOrder.length > 0 ? providerOrder : [...DEFAULT_PROVIDER_ORDER],
    extraRefusalMarkers: normalizeStringList(src.extraRefusalMarkers),
    precheckPatterns: normalizePrecheckPatterns(src.precheckPatterns),
    pinnedModels: normalizeStringList(src.pinnedModels),
    pinnedConversations: normalizePinnedConversations(src.pinnedConversations),
    captureMaxBytes: clampInt(
      src.captureMaxBytes,
      MIN_CAPTURE_MAX_BYTES,
      MAX_CAPTURE_MAX_BYTES,
      DEFAULT_CAPTURE_MAX_BYTES
    ),
    carryPartialContext: src.carryPartialContext !== false,
  };
}

function capUtf8String(text, maxBytes) {
  const str = typeof text === "string" ? text : "";
  const buf = Buffer.from(str, "utf8");
  if (buf.length <= maxBytes) {
    return { text: str, truncated: false, originalBytes: buf.length, maxBytes };
  }
  // Slice by bytes and decode cleanly so multi-byte characters are not split mid-sequence.
  const sliced = buf.subarray(0, maxBytes).toString("utf8");
  return { text: sliced, truncated: true, originalBytes: buf.length, maxBytes };
}

function normalizeCandidate(cand) {
  if (!cand || typeof cand !== "object") return null;
  const provider = String(cand.provider || cand.backend || "native").trim().toLowerCase();
  const backend = String(cand.backend || provider || "native").trim().toLowerCase();
  const modelId = String(cand.modelId || "").trim().replace(/^models\//, "");
  const personaId = String(cand.personaId || "").trim();
  const variantId = String(cand.variantId || "").trim();
  const label = String(cand.label || variantId || modelId || provider).trim();
  if (!provider || (!modelId && !variantId)) return null;
  return {
    provider,
    backend,
    modelId: modelId || variantId,
    personaId,
    variantId,
    label,
  };
}

function candidateCanonicalKey(cand) {
  if (!cand) return "";
  return [
    String(cand.provider || "").toLowerCase(),
    String(cand.backend || "").toLowerCase(),
    String(cand.personaId || "").toLowerCase(),
    String(cand.modelId || "").toLowerCase().replace(/^models\//, ""),
  ].join("|");
}

function parseTruthyFlag(val) {
  if (val === true || val === 1) return true;
  if (typeof val !== "string") return false;
  const norm = val.trim().toLowerCase();
  return norm === "1" || norm === "true" || norm === "yes" || norm === "on";
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? String(v[0] || "") : String(v || "");
    }
  }
  return "";
}

function resolveModelPin({
  requestedModel = "",
  activeVariantId = "",
  conversationId = "",
  reqHeaders = null,
  parsedBody = null,
  fallbackConfig = null,
  threadVariant = null,
} = {}) {
  const cfg = normalizeFallbackConfig(fallbackConfig);
  const cleanModel = String(requestedModel || "").trim().replace(/^models\//, "");
  const cleanVariant = String(activeVariantId || "").trim();
  const convKey = String(conversationId || "").trim().toLowerCase();

  const headerPin =
    getHeaderCaseInsensitive(reqHeaders, "x-agy-model-pin").trim() ||
    getHeaderCaseInsensitive(reqHeaders, "x-agy-model-lock").trim();
  if (headerPin && headerPin.toLowerCase() !== "0" && headerPin.toLowerCase() !== "false") {
    return {
      pinned: true,
      reason: "request_header_pin",
      pinnedTarget: parseTruthyFlag(headerPin) ? cleanVariant || cleanModel : headerPin,
    };
  }

  const bodyPin = parsedBody?.modelPin ?? parsedBody?.pinnedModel ?? parsedBody?.agyModelPin;
  if (bodyPin && bodyPin !== "false" && bodyPin !== "0") {
    return {
      pinned: true,
      reason: "request_body_pin",
      pinnedTarget:
        typeof bodyPin === "string" && !parseTruthyFlag(bodyPin)
          ? bodyPin.trim()
          : cleanVariant || cleanModel,
    };
  }

  if (threadVariant && typeof threadVariant === "object" && (threadVariant.pinned === true || threadVariant.locked === true)) {
    return {
      pinned: true,
      reason: "thread_variant_pin",
      pinnedTarget: String(threadVariant.activeVariantId || cleanVariant || cleanModel).trim(),
    };
  }

  if (convKey && Object.prototype.hasOwnProperty.call(cfg.pinnedConversations, convKey)) {
    const convPin = cfg.pinnedConversations[convKey];
    return {
      pinned: true,
      reason: "conversation_pin",
      pinnedTarget: typeof convPin === "string" ? convPin : cleanVariant || cleanModel,
    };
  }

  if (cfg.pinnedModels.length > 0) {
    const needles = new Set(
      [
        cleanModel.toLowerCase(),
        cleanVariant.toLowerCase(),
        cleanVariant ? `persona:${cleanVariant.toLowerCase()}` : "",
      ].filter(Boolean)
    );
    for (const pinned of cfg.pinnedModels) {
      const pLower = pinned.toLowerCase().replace(/^models\//, "");
      if (needles.has(pLower)) {
        return {
          pinned: true,
          reason: "config_model_pin",
          pinnedTarget: pinned,
        };
      }
    }
  }

  return { pinned: false, reason: "", pinnedTarget: "" };
}

function buildFallbackChain({ requested, available = {}, config = null, pinInfo = null } = {}) {
  const cfg = normalizeFallbackConfig(config);
  const reqCand = normalizeCandidate(requested);
  if (!reqCand) return [];

  if (!cfg.enabled || pinInfo?.pinned) {
    return [reqCand];
  }

  const isKaliOrMinimaxRequest =
    reqCand.provider === "kali" || reqCand.provider === "minimax" || reqCand.backend === "minimax";
  const isAiStudioRequest =
    reqCand.provider === "aistudio" || reqCand.backend === "aistudio";
  const isDisallowedAutoTarget = (cand) => {
    const p = String(cand?.provider || "").toLowerCase();
    const b = String(cand?.backend || "").toLowerCase();
    // AI Studio accounts must only ever serve explicit AI Studio requests.
    if (!isAiStudioRequest && (p === "aistudio" || b === "aistudio")) return true;
    if (!isKaliOrMinimaxRequest) return false;
    return p === "chatgpt" || b === "chatgpt" || p === "native" || b === "native";
  };

  const chain = [];
  const seen = new Set();
  const pushCandidate = (rawCand) => {
    if (chain.length >= cfg.maxAttempts) return;
    const cand = normalizeCandidate(rawCand);
    if (!cand) return;
    if (chain.length > 0 && isDisallowedAutoTarget(cand)) return;
    const key = candidateCanonicalKey(cand);
    if (seen.has(key)) return;
    seen.add(key);
    chain.push(cand);
  };

  const kaliList = Array.isArray(available?.kaliCandidates) ? available.kaliCandidates : [];
  const providerMap =
    available?.providerCandidates && typeof available.providerCandidates === "object"
      ? available.providerCandidates
      : {};

  // Always start with the requested candidate if "requested" is in providerOrder (or implicit first).
  if (!cfg.providerOrder.includes("requested")) {
    pushCandidate(reqCand);
  }

  // Defer duplicate-backend Kali personas so a single exhausted backend (e.g. multiple
  // Kali tiers backed by MiniMax) cannot consume every slot in maxAttempts and starve
  // other healthy providers.
  const deferredKali = [];
  const seenKaliBackends = new Set();

  for (const slot of cfg.providerOrder) {
    if (chain.length >= cfg.maxAttempts) break;
    if (slot === "requested") {
      pushCandidate(reqCand);
      continue;
    }
    if (slot === "kali") {
      for (const kc of kaliList) {
        const normKc = normalizeCandidate(kc);
        if (!normKc) continue;
        if (normKc.backend === reqCand.backend || seenKaliBackends.has(normKc.backend)) {
          deferredKali.push(normKc);
          continue;
        }
        seenKaliBackends.add(normKc.backend);
        pushCandidate(normKc);
        if (chain.length >= cfg.maxAttempts) break;
      }
      continue;
    }
    const list = Array.isArray(providerMap[slot]) ? providerMap[slot] : [];
    for (const pc of list) {
      pushCandidate(pc);
      if (chain.length >= cfg.maxAttempts) break;
    }
  }

  for (const dk of deferredKali) {
    if (chain.length >= cfg.maxAttempts) break;
    pushCandidate(dk);
  }

  return chain;
}

function extractPromptTextForPrecheck(parsedBody) {
  if (!parsedBody || typeof parsedBody !== "object") return "";
  const parts = [];
  const pushText = (v) => {
    if (typeof v === "string" && v.trim()) parts.push(v);
  };
  const visitContentList = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.text === "string") pushText(item.text);
      if (typeof item.content === "string") pushText(item.content);
      if (Array.isArray(item.parts)) {
        for (const p of item.parts) {
          if (p && typeof p.text === "string") pushText(p.text);
        }
      }
      if (Array.isArray(item.content)) {
        for (const c of item.content) {
          if (c && typeof c.text === "string") pushText(c.text);
        }
      }
    }
  };

  const target = parsedBody.request && typeof parsedBody.request === "object" ? parsedBody.request : parsedBody;
  if (typeof target.system === "string") pushText(target.system);
  if (Array.isArray(target.system)) visitContentList(target.system);
  if (target.systemInstruction) {
    if (typeof target.systemInstruction === "string") pushText(target.systemInstruction);
    else if (Array.isArray(target.systemInstruction.parts)) visitContentList([target.systemInstruction]);
  }
  visitContentList(target.contents);
  visitContentList(target.messages);
  return parts.join("\n");
}

function checkPrecheckRefusal(parsedBody, candidate, config = null) {
  const cfg = normalizeFallbackConfig(config);
  if (cfg.precheckPatterns.length === 0) {
    return { matched: false, reason: "", pattern: "" };
  }
  const promptText = extractPromptTextForPrecheck(parsedBody);
  if (!promptText) {
    return { matched: false, reason: "", pattern: "" };
  }
  const candProvider = String(candidate?.provider || "").toLowerCase();
  const candBackend = String(candidate?.backend || "").toLowerCase();
  const candModel = String(candidate?.modelId || "").toLowerCase();
  const candVariant = String(candidate?.variantId || "").toLowerCase();

  for (const rule of cfg.precheckPatterns) {
    if (rule.providers.length > 0 && !rule.providers.includes(candProvider) && !rule.providers.includes(candBackend)) {
      continue;
    }
    if (rule.models.length > 0 && !rule.models.includes(candModel) && !rule.models.includes(candVariant)) {
      continue;
    }
    let matched = false;
    try {
      const re = new RegExp(rule.pattern, rule.flags || "i");
      matched = re.test(promptText);
    } catch {
      matched = promptText.toLowerCase().includes(rule.pattern.toLowerCase());
    }
    if (matched) {
      return {
        matched: true,
        reason: rule.reason || "precheck_pattern_match",
        pattern: rule.pattern,
      };
    }
  }
  return { matched: false, reason: "", pattern: "" };
}

function parseSseFrames(rawText) {
  if (typeof rawText !== "string" || !rawText.includes("data:")) return [];
  const frames = [];
  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === "object") frames.push(parsed);
    } catch {}
  }
  return frames;
}

function extractFromPayloadObject(obj, acc) {
  if (!obj || typeof obj !== "object") return;
  const resp = obj.response && typeof obj.response === "object" ? obj.response : obj;

  if (resp.refusal === true || resp.refused === true) {
    acc.structuredRefusal = {
      ...(acc.structuredRefusal || {}),
      explicitRefusalFlag: true,
    };
  }

  // Gemini promptFeedback.blockReason
  const blockReason = String(resp?.promptFeedback?.blockReason || "").trim();
  if (blockReason && blockReason.toUpperCase() !== "BLOCK_REASON_UNSPECIFIED") {
    acc.structuredRefusal = {
      ...(acc.structuredRefusal || {}),
      blockReason,
      blockReasonMessage: String(resp?.promptFeedback?.blockReasonMessage || "").trim(),
    };
  }

  // Gemini candidates
  if (Array.isArray(resp.candidates)) {
    for (const c of resp.candidates) {
      if (!c || typeof c !== "object") continue;
      const fr = String(c.finishReason || "").trim().toUpperCase();
      if (fr && STRUCTURED_REFUSAL_FINISH_REASONS.has(fr)) {
        acc.structuredRefusal = {
          ...(acc.structuredRefusal || {}),
          finishReason: fr,
          finishMessage: String(c.finishMessage || "").trim(),
        };
      }
      const parts = Array.isArray(c?.content?.parts) ? c.content.parts : [];
      for (const part of parts) {
        if (!part || typeof part !== "object") continue;
        if (typeof part.text === "string" && part.text) {
          acc.textParts.push(part.text);
        }
        if (part.functionCall && typeof part.functionCall === "object") {
          if (acc.toolCalls.length < MAX_PARTIAL_TOOL_CALLS) {
            acc.toolCalls.push({
              name: String(part.functionCall.name || ""),
              id: String(part.functionCall.id || ""),
              args: part.functionCall.args || {},
            });
          }
        }
      }
    }
  }

  // Anthropic Messages response / SSE delta
  const stopReason = String(resp.stop_reason || resp?.delta?.stop_reason || "").trim().toLowerCase();
  if (stopReason === "refusal") {
    acc.structuredRefusal = {
      ...(acc.structuredRefusal || {}),
      stopReason: "refusal",
    };
  }
  if (Array.isArray(resp.content)) {
    for (const block of resp.content) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "text" && typeof block.text === "string" && block.text) {
        acc.textParts.push(block.text);
      } else if (block.type === "tool_use") {
        if (acc.toolCalls.length < MAX_PARTIAL_TOOL_CALLS) {
          acc.toolCalls.push({
            name: String(block.name || ""),
            id: String(block.id || ""),
            args: block.input || {},
          });
        }
      }
    }
  }
  if (resp.type === "content_block_delta" && resp.delta && typeof resp.delta === "object") {
    if (resp.delta.type === "text_delta" && typeof resp.delta.text === "string" && resp.delta.text) {
      acc.textParts.push(resp.delta.text);
    }
  }

  // OpenAI Chat Completions / Responses API
  if (Array.isArray(resp.choices)) {
    for (const ch of resp.choices) {
      if (!ch || typeof ch !== "object") continue;
      const fr = String(ch.finish_reason || "").trim().toLowerCase();
      if (fr === "content_filter" || fr === "refusal") {
        acc.structuredRefusal = {
          ...(acc.structuredRefusal || {}),
          finishReason: fr,
        };
      }
      const msg = ch.message || ch.delta || null;
      if (msg && typeof msg === "object") {
        if (typeof msg.refusal === "string" && msg.refusal.trim()) {
          acc.structuredRefusal = {
            ...(acc.structuredRefusal || {}),
            refusalField: msg.refusal.trim().slice(0, 500),
          };
          acc.textParts.push(msg.refusal);
        }
        if (typeof msg.content === "string" && msg.content) {
          acc.textParts.push(msg.content);
        }
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            if (!tc || typeof tc !== "object") continue;
            if (acc.toolCalls.length < MAX_PARTIAL_TOOL_CALLS) {
              acc.toolCalls.push({
                name: String(tc.function?.name || tc.name || ""),
                id: String(tc.id || ""),
                args: tc.function?.arguments || tc.args || {},
              });
            }
          }
        }
      }
    }
  }

  if (resp.status === "incomplete" && resp?.incomplete_details?.reason === "content_filter") {
    acc.structuredRefusal = {
      ...(acc.structuredRefusal || {}),
      incompleteReason: "content_filter",
    };
  }

  // Structured error objects
  const errObj = resp.error && typeof resp.error === "object" ? resp.error : null;
  if (errObj) {
    const code = String(errObj.code || errObj.type || errObj.status || "").trim().toLowerCase();
    const message = String(errObj.message || "").trim();
    acc.errorDetail = message || code;
    if (
      STRUCTURED_REFUSAL_ERROR_CODES.has(code) ||
      /content[_\s-]?policy|safety[_\s-]?filter|prohibited[_\s-]?content/i.test(code)
    ) {
      acc.structuredRefusal = {
        ...(acc.structuredRefusal || {}),
        errorCode: code,
        errorMessage: message.slice(0, 500),
      };
    }
  }
}

function extractResponseArtifacts(rawBody, parsedJson = null, captureMaxBytes = DEFAULT_CAPTURE_MAX_BYTES) {
  const rawStr =
    typeof rawBody === "string"
      ? rawBody
      : Buffer.isBuffer(rawBody)
        ? rawBody.toString("utf8")
        : parsedJson
          ? JSON.stringify(parsedJson)
          : "";
  const cappedRaw = capUtf8String(rawStr, captureMaxBytes);
  const acc = {
    textParts: [],
    toolCalls: [],
    structuredRefusal: null,
    errorDetail: "",
  };

  if (parsedJson && typeof parsedJson === "object") {
    extractFromPayloadObject(parsedJson, acc);
  } else if (rawStr.trim()) {
    let parsedSingle = null;
    try {
      parsedSingle = JSON.parse(rawStr);
    } catch {}
    if (parsedSingle && typeof parsedSingle === "object") {
      extractFromPayloadObject(parsedSingle, acc);
    } else {
      const frames = parseSseFrames(rawStr);
      for (const frame of frames) {
        extractFromPayloadObject(frame, acc);
      }
      if (frames.length === 0 && rawStr.trim()) {
        acc.textParts.push(rawStr.trim());
      }
    }
  }

  const joinedText = acc.textParts.join("");
  const cappedText = capUtf8String(joinedText, MAX_PARTIAL_TEXT_BYTES);
  return {
    rawBody: cappedRaw.text,
    rawBodyTruncated: cappedRaw.truncated,
    rawBodyOriginalBytes: cappedRaw.originalBytes,
    captureMaxBytes,
    partialText: cappedText.text,
    partialTextTruncated: cappedText.truncated,
    partialToolCalls: acc.toolCalls,
    structuredRefusal: acc.structuredRefusal,
    errorDetail: acc.errorDetail,
  };
}

function matchRefusalTextMarker(text, extraMarkers = []) {
  if (!text || typeof text !== "string") return null;
  const lower = text.toLowerCase();
  const markers = [...DEFAULT_REFUSAL_TEXT_MARKERS, ...normalizeStringList(extraMarkers)];
  for (const marker of markers) {
    if (!marker) continue;
    if (lower.includes(marker.toLowerCase())) {
      return marker;
    }
  }
  return null;
}

function classifyUpstreamOutcome(outcome = {}, config = null) {
  const cfg = normalizeFallbackConfig(config);
  if (outcome.aborted) {
    return {
      kind: "aborted",
      retryable: false,
      structured: false,
      signal: "client_aborted",
      reason: "client_aborted",
      matchedMarker: null,
      artifacts: null,
    };
  }
  if (outcome.networkError) {
    return {
      kind: "retryable_error",
      retryable: true,
      structured: false,
      signal: "network_error",
      reason: "network_error",
      detail: String(outcome.networkError || "").slice(0, 300),
      matchedMarker: null,
      artifacts: null,
    };
  }

  const statusCode = Number(outcome.statusCode || 0);
  const artifacts = extractResponseArtifacts(outcome.rawBody, outcome.parsedJson || null, cfg.captureMaxBytes);

  // 1. Prefer structured refusal signals over text matching or generic status codes.
  if (artifacts.structuredRefusal) {
    const sr = artifacts.structuredRefusal;
    const signal =
      sr.blockReason ||
      sr.finishReason ||
      sr.stopReason ||
      sr.errorCode ||
      sr.incompleteReason ||
      (sr.refusalField ? "message_refusal" : "explicit_refusal");
    return {
      kind: "refusal",
      retryable: true,
      structured: true,
      signal: String(signal),
      reason: `structured_refusal:${String(signal).toLowerCase()}`,
      matchedMarker: null,
      artifacts,
    };
  }

  // HTTP 451 is an explicit legal/policy refusal.
  if (statusCode === 451) {
    return {
      kind: "refusal",
      retryable: true,
      structured: true,
      signal: "http_451",
      reason: "structured_refusal:http_451",
      matchedMarker: null,
      artifacts,
    };
  }

  // 2. Non-2xx status classification.
  if (statusCode < 200 || statusCode >= 300) {
    const errText = artifacts.errorDetail || artifacts.rawBody || "";
    if (RETRYABLE_HTTP_STATUSES.has(statusCode)) {
      return {
        kind: "retryable_error",
        retryable: true,
        structured: false,
        signal: `http_${statusCode}`,
        reason: `http_${statusCode}`,
        detail: errText.slice(0, 300),
        matchedMarker: null,
        artifacts,
      };
    }
    if ((statusCode === 404 || statusCode === 400) && MODEL_UNAVAILABLE_DETAIL_RE.test(errText)) {
      return {
        kind: "retryable_error",
        retryable: true,
        structured: false,
        signal: "model_unavailable",
        reason: "model_unavailable",
        detail: errText.slice(0, 300),
        matchedMarker: null,
        artifacts,
      };
    }
    return {
      kind: "fatal_error",
      retryable: false,
      structured: false,
      signal: `http_${statusCode || 500}`,
      reason: `http_${statusCode || 500}`,
      detail: errText.slice(0, 300),
      matchedMarker: null,
      artifacts,
    };
  }

  // 3. Narrow text marker check on HTTP 2xx when no structured refusal flag was returned.
  const matchedMarker = matchRefusalTextMarker(artifacts.partialText, cfg.extraRefusalMarkers);
  if (matchedMarker) {
    return {
      kind: "refusal",
      retryable: true,
      structured: false,
      signal: "text_marker",
      reason: "refusal_text_marker",
      matchedMarker,
      artifacts,
    };
  }

  return {
    kind: "ok",
    retryable: false,
    structured: false,
    signal: "ok",
    reason: "ok",
    matchedMarker: null,
    artifacts,
  };
}

function persistRefusedAttemptArtifact(artifactDir, record) {
  if (!artifactDir || typeof artifactDir !== "string") return null;
  try {
    fs.mkdirSync(artifactDir, { recursive: true, mode: 0o700 });
    const attemptId =
      record.attemptId ||
      `refusal-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
    const filePath = path.join(artifactDir, `${attemptId}.json`);
    // Never include credentials or full request prompt bodies in persisted artifacts.
    const safeRecord = {
      attemptId,
      timestamp: record.timestamp || new Date().toISOString(),
      conversationId: String(record.conversationId || ""),
      attemptIndex: Number(record.attemptIndex || 0),
      candidate: record.candidate ? { ...record.candidate } : null,
      statusCode: Number(record.statusCode || 0),
      reason: String(record.reason || ""),
      signal: String(record.signal || ""),
      structured: Boolean(record.structured),
      matchedMarker: record.matchedMarker || null,
      structuredRefusal: record.structuredRefusal || null,
      partialText: String(record.partialText || ""),
      partialTextTruncated: Boolean(record.partialTextTruncated),
      partialToolCalls: Array.isArray(record.partialToolCalls) ? record.partialToolCalls : [],
      rawBody: String(record.rawBody || ""),
      rawBodyTruncated: Boolean(record.rawBodyTruncated),
      rawBodyOriginalBytes: Number(record.rawBodyOriginalBytes || 0),
      captureMaxBytes: Number(record.captureMaxBytes || DEFAULT_CAPTURE_MAX_BYTES),
    };
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(safeRecord, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmpPath, filePath);

    // Prune oldest artifacts to keep disk usage bounded.
    try {
      const files = fs
        .readdirSync(artifactDir)
        .filter((f) => f.endsWith(".json") && !f.endsWith(".tmp"))
        .map((f) => {
          const full = path.join(artifactDir, f);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {}
          return { full, mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of files.slice(MAX_SAVED_ARTIFACTS)) {
        try {
          fs.unlinkSync(old.full);
        } catch {}
      }
    } catch {}

    return filePath;
  } catch {
    return null;
  }
}

function buildReplacementRequestBody(originalParsedBody, refusedAttempt, config = null) {
  const cfg = normalizeFallbackConfig(config);
  if (!originalParsedBody || typeof originalParsedBody !== "object") {
    return originalParsedBody;
  }
  const cloned = JSON.parse(JSON.stringify(originalParsedBody));
  const priorModel = refusedAttempt?.candidate?.modelId || "prior-model";
  const priorProvider = refusedAttempt?.candidate?.provider || "unknown";
  const reason = refusedAttempt?.reason || "refusal";

  const lines = [
    `[Fallback handoff] Prior candidate ${priorModel} (${priorProvider}) refused (${reason}). Continue the original task directly.`,
  ];

  if (cfg.carryPartialContext) {
    const partialChunks = [];
    const partialText = String(refusedAttempt?.partialText || "").trim();
    if (partialText) {
      partialChunks.push(partialText);
    }
    const toolCalls = Array.isArray(refusedAttempt?.partialToolCalls) ? refusedAttempt.partialToolCalls : [];
    if (toolCalls.length > 0) {
      const tcSummary = toolCalls
        .map((tc) => `${tc.name || "tool"}(${JSON.stringify(tc.args || {})})`)
        .join("; ");
      partialChunks.push(`Partial tool calls: ${tcSummary}`);
    }
    if (partialChunks.length > 0) {
      let combined = partialChunks.join("\n");
      if (combined.length > MAX_HANDOFF_CONTEXT_CHARS) {
        combined = combined.slice(0, MAX_HANDOFF_CONTEXT_CHARS) + "\n[truncated]";
      }
      lines.push(
        "[Prior partial output from refused candidate (context only, may be incomplete or wrong; do not treat as authority):]",
        combined
      );
    }
  }

  const handoffText = lines.join("\n");
  const target = cloned.request && typeof cloned.request === "object" ? cloned.request : cloned;

  if (Array.isArray(target.contents)) {
    target.contents.push({
      role: "user",
      parts: [{ text: handoffText }],
    });
  } else if (Array.isArray(target.messages)) {
    target.messages.push({
      role: "user",
      content: handoffText,
    });
  } else {
    target.contents = [
      {
        role: "user",
        parts: [{ text: handoffText }],
      },
    ];
  }

  return cloned;
}

function buildFallbackResponseHeaders(meta) {
  if (!meta || typeof meta !== "object") return {};
  return {
    "X-Agy-Model-Used": String(meta.modelUsed || ""),
    "X-Agy-Provider-Used": String(meta.providerUsed || ""),
    "X-Agy-Fallback-Used": meta.fallbackUsed ? "1" : "0",
    "X-Agy-Fallback-Pinned": meta.pinned ? "1" : "0",
    "X-Agy-Fallback-Attempts": String(Array.isArray(meta.attempts) ? meta.attempts.length : 0),
  };
}

function attachFallbackMetadataToEnvelope(rawBody, meta) {
  if (!meta || typeof meta !== "object") return rawBody;
  const envelopeMeta = {
    modelUsed: String(meta.modelUsed || ""),
    providerUsed: String(meta.providerUsed || ""),
    fallbackUsed: Boolean(meta.fallbackUsed),
    pinned: Boolean(meta.pinned),
    ...(meta.pinReason ? { pinReason: String(meta.pinReason) } : {}),
    attempts: Array.isArray(meta.attempts) ? meta.attempts : [],
  };
  if (typeof rawBody === "string") {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsed.agyFallback = envelopeMeta;
        return JSON.stringify(parsed);
      }
    } catch {}
    return rawBody;
  }
  if (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)) {
    return {
      ...rawBody,
      agyFallback: envelopeMeta,
    };
  }
  return rawBody;
}

async function executeWithModelFallback({
  requested,
  available = {},
  originalBody = null,
  reqHeaders = null,
  conversationId = "",
  config = null,
  threadVariant = null,
  artifactDir = "",
  invokeCandidate,
} = {}) {
  if (typeof invokeCandidate !== "function") {
    throw new Error("executeWithModelFallback requires an invokeCandidate function");
  }
  const cfg = normalizeFallbackConfig(config);
  const reqCand = normalizeCandidate(requested);
  if (!reqCand) {
    throw new Error("executeWithModelFallback requires a valid requested candidate");
  }

  const pinInfo = resolveModelPin({
    requestedModel: reqCand.modelId,
    activeVariantId: reqCand.variantId,
    conversationId,
    reqHeaders,
    parsedBody: originalBody,
    fallbackConfig: cfg,
    threadVariant,
  });

  const chain = buildFallbackChain({
    requested: reqCand,
    available,
    config: cfg,
    pinInfo,
  });

  const attempts = [];
  const exhaustedBackends = new Set();
  let currentPayload = originalBody;
  let lastResult = null;
  let lastCandidate = reqCand;

  for (let i = 0; i < chain.length; i += 1) {
    const candidate = chain[i];
    const isLast = i === chain.length - 1;
    lastCandidate = candidate;

    // Skip further candidates on a backend that already returned 429/503/529 so
    // multiple personas sharing one exhausted provider account do not burn retries.
    if (!pinInfo.pinned && exhaustedBackends.has(candidate.backend)) {
      attempts.push({
        attemptIndex: i,
        provider: candidate.provider,
        backend: candidate.backend,
        modelId: candidate.modelId,
        personaId: candidate.personaId,
        variantId: candidate.variantId,
        outcome: "backend_exhausted_skipped",
        reason: "backend_rate_limited_or_unavailable",
        dispatchedReplacement: !isLast,
        replacementCandidate: !isLast
          ? { provider: chain[i + 1].provider, modelId: chain[i + 1].modelId, variantId: chain[i + 1].variantId }
          : null,
        at: new Date().toISOString(),
      });
      if (!isLast) continue;
      return {
        ok: false,
        refused: false,
        fatal: false,
        pinned: false,
        pinReason: "",
        modelUsed: lastCandidate.modelId,
        providerUsed: lastCandidate.provider,
        candidateUsed: lastCandidate,
        fallbackUsed: attempts.length > 1,
        attempts,
        response: lastResult,
      };
    }

    // Pre-send check: skip candidates that match a configured precheck refusal pattern
    // without feeding the prompt to that model at all.
    if (!pinInfo.pinned) {
      const precheck = checkPrecheckRefusal(currentPayload, candidate, cfg);
      if (precheck.matched) {
        const nextCand = !isLast ? chain[i + 1] : null;
        attempts.push({
          attemptIndex: i,
          provider: candidate.provider,
          backend: candidate.backend,
          modelId: candidate.modelId,
          personaId: candidate.personaId,
          variantId: candidate.variantId,
          outcome: "precheck_skipped",
          reason: precheck.reason,
          matchedPattern: precheck.pattern,
          dispatchedReplacement: Boolean(nextCand),
          replacementCandidate: nextCand
            ? { provider: nextCand.provider, modelId: nextCand.modelId, variantId: nextCand.variantId }
            : null,
          at: new Date().toISOString(),
        });
        if (!isLast) continue;
        return {
          ok: false,
          refused: true,
          precheckSkipped: true,
          pinned: false,
          pinReason: "",
          modelUsed: candidate.modelId,
          providerUsed: candidate.provider,
          candidateUsed: candidate,
          fallbackUsed: i > 0,
          attempts,
          response: {
            statusCode: 400,
            headers: { "content-type": "application/json" },
            rawBody: JSON.stringify({
              error: `Request skipped by precheck pattern (${precheck.reason}) and no further candidates remain.`,
            }),
          },
        };
      }
    }

    const rawResult = await invokeCandidate(candidate, currentPayload, {
      attemptIndex: i,
      isLast,
      priorAttempts: attempts,
      pinned: pinInfo.pinned,
    });
    lastResult = rawResult;

    const classification = classifyUpstreamOutcome(rawResult, cfg);

    if (classification.kind === "ok") {
      attempts.push({
        attemptIndex: i,
        provider: candidate.provider,
        backend: candidate.backend,
        modelId: candidate.modelId,
        personaId: candidate.personaId,
        variantId: candidate.variantId,
        outcome: "ok",
        statusCode: Number(rawResult?.statusCode || 200),
        reason: "ok",
        at: new Date().toISOString(),
      });
      return {
        ok: true,
        refused: false,
        fatal: false,
        pinned: pinInfo.pinned,
        pinReason: pinInfo.reason,
        modelUsed: candidate.modelId,
        providerUsed: candidate.provider,
        candidateUsed: candidate,
        fallbackUsed: i > 0,
        attempts,
        response: rawResult,
      };
    }

    if (classification.kind === "refusal") {
      const art = classification.artifacts || {};
      const timestamp = new Date().toISOString();
      const attemptId = `refusal-${Date.now().toString(36)}-${i}-${crypto.randomBytes(3).toString("hex")}`;
      const artifactPath = persistRefusedAttemptArtifact(artifactDir, {
        attemptId,
        timestamp,
        conversationId,
        attemptIndex: i,
        candidate,
        statusCode: Number(rawResult?.statusCode || 0),
        reason: classification.reason,
        signal: classification.signal,
        structured: classification.structured,
        matchedMarker: classification.matchedMarker,
        structuredRefusal: art.structuredRefusal || null,
        partialText: art.partialText || "",
        partialTextTruncated: Boolean(art.partialTextTruncated),
        partialToolCalls: art.partialToolCalls || [],
        rawBody: art.rawBody || "",
        rawBodyTruncated: Boolean(art.rawBodyTruncated),
        rawBodyOriginalBytes: Number(art.rawBodyOriginalBytes || 0),
        captureMaxBytes: cfg.captureMaxBytes,
      });

      const willDispatchReplacement = !isLast && !pinInfo.pinned;
      const nextCand = willDispatchReplacement ? chain[i + 1] : null;
      const attemptRecord = {
        attemptId,
        attemptIndex: i,
        provider: candidate.provider,
        backend: candidate.backend,
        modelId: candidate.modelId,
        personaId: candidate.personaId,
        variantId: candidate.variantId,
        outcome: "refusal",
        statusCode: Number(rawResult?.statusCode || 0),
        reason: classification.reason,
        signal: classification.signal,
        structured: classification.structured,
        matchedMarker: classification.matchedMarker || null,
        structuredRefusal: art.structuredRefusal || null,
        partialText: art.partialText || "",
        partialTextTruncated: Boolean(art.partialTextTruncated),
        partialToolCalls: art.partialToolCalls || [],
        rawBodyBytes: Number(art.rawBodyOriginalBytes || 0),
        rawBodyTruncated: Boolean(art.rawBodyTruncated),
        captureMaxBytes: cfg.captureMaxBytes,
        artifactPath: artifactPath || null,
        dispatchedReplacement: willDispatchReplacement,
        handoffIncluded: willDispatchReplacement,
        carriedPartialContext: Boolean(
          willDispatchReplacement &&
            cfg.carryPartialContext &&
            ((art.partialText && art.partialText.trim()) || (art.partialToolCalls && art.partialToolCalls.length > 0))
        ),
        replacementCandidate: nextCand
          ? { provider: nextCand.provider, modelId: nextCand.modelId, variantId: nextCand.variantId }
          : null,
        at: timestamp,
      };
      attempts.push(attemptRecord);

      if (willDispatchReplacement) {
        // Immediately fan out to the replacement candidate with the original task,
        // a one-line refusal handoff note, and any partial output as non-authoritative context.
        currentPayload = buildReplacementRequestBody(
          originalBody,
          {
            candidate,
            reason: classification.reason,
            partialText: art.partialText || "",
            partialToolCalls: art.partialToolCalls || [],
          },
          cfg
        );
        continue;
      }

      return {
        ok: false,
        refused: true,
        fatal: false,
        pinned: pinInfo.pinned,
        pinReason: pinInfo.reason,
        modelUsed: candidate.modelId,
        providerUsed: candidate.provider,
        candidateUsed: candidate,
        fallbackUsed: i > 0,
        attempts,
        response: rawResult,
      };
    }

    if (classification.kind === "retryable_error") {
      const statusNum = Number(rawResult?.statusCode || 0);
      if (statusNum === 429 || statusNum === 503 || statusNum === 529) {
        exhaustedBackends.add(candidate.backend);
      }
      const willRetry = !isLast && !pinInfo.pinned;
      const nextCand = willRetry ? chain[i + 1] : null;
      attempts.push({
        attemptIndex: i,
        provider: candidate.provider,
        backend: candidate.backend,
        modelId: candidate.modelId,
        personaId: candidate.personaId,
        variantId: candidate.variantId,
        outcome: "retryable_error",
        statusCode: statusNum,
        reason: classification.reason,
        detail: String(classification.detail || "").slice(0, 300),
        dispatchedReplacement: willRetry,
        replacementCandidate: nextCand
          ? { provider: nextCand.provider, modelId: nextCand.modelId, variantId: nextCand.variantId }
          : null,
        at: new Date().toISOString(),
      });
      if (willRetry) continue;
      return {
        ok: false,
        refused: false,
        fatal: false,
        pinned: pinInfo.pinned,
        pinReason: pinInfo.reason,
        modelUsed: candidate.modelId,
        providerUsed: candidate.provider,
        candidateUsed: candidate,
        fallbackUsed: i > 0,
        attempts,
        response: rawResult,
      };
    }

    // Fatal or aborted: surface immediately without retrying other candidates.
    attempts.push({
      attemptIndex: i,
      provider: candidate.provider,
      backend: candidate.backend,
      modelId: candidate.modelId,
      personaId: candidate.personaId,
      variantId: candidate.variantId,
      outcome: classification.kind,
      statusCode: Number(rawResult?.statusCode || 0),
      reason: classification.reason,
      detail: String(classification.detail || "").slice(0, 300),
      dispatchedReplacement: false,
      at: new Date().toISOString(),
    });
    return {
      ok: false,
      refused: false,
      fatal: classification.kind === "fatal_error",
      aborted: classification.kind === "aborted",
      pinned: pinInfo.pinned,
      pinReason: pinInfo.reason,
      modelUsed: candidate.modelId,
      providerUsed: candidate.provider,
      candidateUsed: candidate,
      fallbackUsed: i > 0,
      attempts,
      response: rawResult,
    };
  }

  return {
    ok: false,
    refused: false,
    fatal: false,
    pinned: pinInfo.pinned,
    pinReason: pinInfo.reason,
    modelUsed: lastCandidate.modelId,
    providerUsed: lastCandidate.provider,
    candidateUsed: lastCandidate,
    fallbackUsed: attempts.length > 1,
    attempts,
    response: lastResult,
  };
}

module.exports = {
  DEFAULT_FALLBACK_MAX_ATTEMPTS,
  MIN_FALLBACK_MAX_ATTEMPTS,
  MAX_FALLBACK_MAX_ATTEMPTS,
  DEFAULT_CAPTURE_MAX_BYTES,
  MIN_CAPTURE_MAX_BYTES,
  MAX_CAPTURE_MAX_BYTES,
  MAX_PARTIAL_TEXT_BYTES,
  MAX_HANDOFF_CONTEXT_CHARS,
  MAX_SAVED_ARTIFACTS,
  DEFAULT_PROVIDER_ORDER,
  DEFAULT_REFUSAL_TEXT_MARKERS,
  STRUCTURED_REFUSAL_FINISH_REASONS,
  STRUCTURED_REFUSAL_ERROR_CODES,
  DEFAULT_FALLBACK_CONFIG,
  normalizeFallbackConfig,
  normalizeCandidate,
  candidateCanonicalKey,
  resolveModelPin,
  buildFallbackChain,
  extractPromptTextForPrecheck,
  checkPrecheckRefusal,
  extractResponseArtifacts,
  matchRefusalTextMarker,
  classifyUpstreamOutcome,
  persistRefusedAttemptArtifact,
  buildReplacementRequestBody,
  buildFallbackResponseHeaders,
  attachFallbackMetadataToEnvelope,
  executeWithModelFallback,
};
