/**
 * Native client for an already-running OpenCode v2 server.
 *
 * The local server owns authentication, provider connections, agent execution,
 * and the rules for using its free models. This module never calls a paid or
 * restricted inference endpoint directly. No on-disk or COS model catalog is
 * used: the public free list is checked against live prices on each request.
 *
 * OpenAPI reference: https://opencode.ai/openapi.json
 */

export const DEFAULT_OPENCODE_SERVER_URL = "http://127.0.0.1:4096";
export const OPENCODE_FREE_CATALOG_URL = "https://opencode.ai/inference/v1/models";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_WAIT_TIMEOUT_MS = 180_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_MODEL_CATALOG_BYTES = 8 * 1024 * 1024;
const MAX_TRANSCRIPT_PAGES = 30;

// Ranking hints only. Every recommended entry must still be present in the
// current public catalog with explicitly zero text input AND output prices.
// Names that disappear or become paid are never returned as free.
const CURATION_ORDER = [
  "deepseek-v4.1-flash-free",
  "mimo-v2.6-flash-free",
  "subq-savant-1.4-free",
  "nemotron-3.5-super-vl-free",
  "muse-ember-1.1-free",
  "hy4-flash-free",
  "flint-v1.1-free",
];

export class OpenCodeBackendError extends Error {
  constructor(message, { code = "opencode_error", status = null, operation = "" } = {}) {
    super(message);
    this.name = "OpenCodeBackendError";
    this.code = code;
    this.status = status;
    this.operation = operation;
  }
}

function validUrl(value) {
  let url;
  try {
    url = new URL(String(value || ""));
  } catch {
    throw new OpenCodeBackendError("Invalid OpenCode server URL", { code: "invalid_configuration" });
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash) {
    throw new OpenCodeBackendError("OpenCode server URL must be an HTTP(S) base address without credentials or query parameters", {
      code: "invalid_configuration",
    });
  }
  return url.href.replace(/\/+$/, "");
}

function resolveAuth(config, env) {
  const auth = config?.auth || {};
  const bearer = auth.token ?? config?.token ?? env.OPENCODE_SERVER_TOKEN ?? "";
  const password = auth.password ?? config?.password ?? env.OPENCODE_SERVER_PASSWORD ?? "";
  if (bearer && password) {
    throw new OpenCodeBackendError("Configure either bearer or basic authentication for OpenCode", {
      code: "invalid_configuration",
    });
  }
  if (bearer) return `Bearer ${String(bearer)}`;
  if (password) {
    const username = auth.username ?? config?.username ?? env.OPENCODE_SERVER_USERNAME ?? "opencode";
    return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  }
  return null;
}

function routeId(id) {
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id)) {
    throw new OpenCodeBackendError("A valid OpenCode session ID is required", {
      code: "invalid_argument",
    });
  }
  return encodeURIComponent(id);
}

function modelRef(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.id !== "string" || !value.id.trim() ||
      typeof value.providerID !== "string" || !value.providerID.trim()) {
    throw new OpenCodeBackendError("OpenCode model must be {providerID, id}; select it from the live model catalog", {
      code: "invalid_argument",
    });
  }
  return {
    id: value.id.trim(),
    providerID: value.providerID.trim(),
    ...(typeof value.variant === "string" && value.variant.trim() ? { variant: value.variant.trim() } : {}),
  };
}

function numericTimeout(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0 || value > 30 * 60_000) {
    throw new OpenCodeBackendError("Timeout must be an integer from 1 to 1800000 ms", {
      code: "invalid_argument",
    });
  }
  return value;
}

function operationError(operation, status) {
  const mapping = {
    400: ["bad_request", "OpenCode rejected the request. Check the selected model or session arguments."],
    401: ["unauthorized", "OpenCode server authentication failed. Check the configured server credentials."],
    403: ["forbidden", "OpenCode refused this operation for the current account."],
    404: ["not_found", "OpenCode session or endpoint was not found. Verify the server is running OpenCode v2."],
    409: ["conflict", "OpenCode reported a conflicting session operation."],
    429: ["rate_limited", "OpenCode or its configured provider is rate limiting requests."],
    503: ["unavailable", "OpenCode reports that this operation is currently unavailable."],
  };
  const [code, message] = mapping[status] || ["http_error", `OpenCode request failed (HTTP ${status})`];
  return new OpenCodeBackendError(message, { code, status, operation });
}

function makeRequestSignal(source, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (source?.aborted) onAbort();
  else source?.addEventListener?.("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  timer.unref?.();
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      source?.removeEventListener?.("abort", onAbort);
    },
  };
}

async function readJsonResponse(response, { maxBytes, operation }) {
  const sizeHeader = response.headers?.get?.("content-length");
  if (sizeHeader && Number(sizeHeader) > maxBytes) {
    throw new OpenCodeBackendError("OpenCode response is too large", { code: "response_too_large", operation });
  }
  let raw = "";
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new OpenCodeBackendError("OpenCode response is too large", {
            code: "response_too_large", operation,
          });
        }
        raw += decoder.decode(value, { stream: true });
      }
      raw += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } else {
    raw = await response.text();
    if (Buffer.byteLength(raw) > maxBytes) {
      throw new OpenCodeBackendError("OpenCode response is too large", { code: "response_too_large", operation });
    }
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new OpenCodeBackendError("OpenCode returned invalid JSON", { code: "invalid_response", operation });
  }
}

async function sendJsonRequest(fetchFn, url, { method = "GET", body, headers = {}, signal, timeoutMs,
  maxBytes = MAX_RESPONSE_BYTES, expectData = false, expectedStatus, operation = method } = {}) {
  const active = makeRequestSignal(signal, numericTimeout(timeoutMs, DEFAULT_TIMEOUT_MS));
  try {
    if (active.signal.aborted) {
      throw new OpenCodeBackendError("OpenCode request cancelled", { code: "cancelled", operation });
    }
    let response;
    try {
      response = await fetchFn(url, {
        method,
        redirect: "error",
        headers: {
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: active.signal,
      });
    } catch {
      if (active.timedOut()) {
        throw new OpenCodeBackendError("OpenCode request timed out", { code: "timeout", operation });
      }
      if (active.signal.aborted) {
        throw new OpenCodeBackendError("OpenCode request cancelled", { code: "cancelled", operation });
      }
      // Do not forward fetch errors: they may embed an auth URL or a token.
      throw new OpenCodeBackendError("Could not reach the OpenCode server", {
        code: "connection_failed", operation,
      });
    }
    if (!response || typeof response.status !== "number") {
      throw new OpenCodeBackendError("OpenCode returned an invalid HTTP response", {
        code: "invalid_response", operation,
      });
    }
    if (!response.ok) throw operationError(operation, response.status);
    if (Array.isArray(expectedStatus) && !expectedStatus.includes(response.status)) {
      throw new OpenCodeBackendError(
        "The OpenCode wait endpoint is unavailable or returned a response other than HTTP 204",
        { code: "unsupported_wait", status: response.status, operation }
      );
    }
    if (response.status === 204) return null;
    const contentType = response.headers?.get?.("content-type") || "";
    if (contentType && !/\bapplication\/(?:json|[a-z0-9.+-]+\+json)\b/i.test(contentType)) {
      throw new OpenCodeBackendError("OpenCode returned a non-JSON page instead of an API response", {
        code: "invalid_response", operation,
      });
    }
    const json = await readJsonResponse(response, { maxBytes, operation });
    if (expectData && (!json || typeof json !== "object" || !Object.hasOwn(json, "data"))) {
      throw new OpenCodeBackendError("OpenCode v2 response is missing its data envelope", {
        code: "invalid_response", operation,
      });
    }
    return json;
  } catch (error) {
    if (error instanceof OpenCodeBackendError) throw error;
    if (active.timedOut()) {
      throw new OpenCodeBackendError("OpenCode request timed out", { code: "timeout", operation });
    }
    if (active.signal.aborted) {
      throw new OpenCodeBackendError("OpenCode request cancelled", { code: "cancelled", operation });
    }
    throw new OpenCodeBackendError("Could not read the OpenCode response", {
      code: "invalid_response", operation,
    });
  } finally {
    active.dispose();
  }
}

function queryString(query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const result = params.toString();
  return result ? `?${result}` : "";
}

function requireArrayEnvelope(response, operation) {
  if (!Array.isArray(response?.data)) {
    throw new OpenCodeBackendError("OpenCode v2 response data is not an array", {
      code: "invalid_response", operation,
    });
  }
  return response;
}

/** Collect only visible text. Assistant reasoning and tool inputs are excluded. */
export function extractOpenCodeTranscript(messages, { includeSystem = false, includeSynthetic = false } = {}) {
  if (!Array.isArray(messages)) {
    throw new OpenCodeBackendError("Expected OpenCode message array", { code: "invalid_argument" });
  }
  const entries = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    let role = null;
    let text = "";
    if (message.type === "user") {
      role = "user";
      text = typeof message.text === "string" ? message.text : "";
    } else if (message.type === "assistant") {
      role = "assistant";
      text = Array.isArray(message.content)
        ? message.content.filter((part) => part?.type === "text" && typeof part.text === "string")
          .map((part) => part.text).join("\n")
        : "";
    } else if (message.type === "system" && includeSystem) {
      role = "system";
      text = typeof message.text === "string" ? message.text : "";
    } else if (message.type === "synthetic" && includeSynthetic) {
      role = "synthetic";
      text = typeof message.text === "string" ? message.text : "";
    }
    if (!role || !text.trim()) continue;
    entries.push({
      role,
      text,
      id: typeof message.id === "string" ? message.id : null,
      createdAt: typeof message.time?.created === "number" ? message.time.created : null,
      ...(message.type === "assistant" && message.model ? { model: message.model } : {}),
    });
  }
  return {
    entries,
    transcript: entries.map((entry) => `${entry.role === "assistant" ? "Assistant" : entry.role === "user" ? "User" : entry.role}: ${entry.text}`).join("\n\n"),
  };
}

function verifiedFreeModel(item) {
  return item && typeof item === "object" &&
    typeof item.id === "string" && item.id.length > 0 &&
    item.cost?.text?.input?.price === 0 &&
    item.cost?.text?.output?.price === 0;
}

function publicModel(item) {
  const canonicalId = typeof item.canonical_id === "string" && item.canonical_id.trim()
    ? item.canonical_id : null;
  return {
    id: item.id,
    name: typeof item.name === "string" ? item.name : item.id,
    canonical_id: canonicalId,
    canonicalKnown: canonicalId !== null,
    // Missing canonical IDs, including stealth models, remain unknown.
    identity: canonicalId === null ? "unknown" : "canonical",
    type: typeof item.type === "string" ? item.type : "unknown",
    family: typeof item.family === "string" ? item.family : null,
    context: Number.isFinite(item.limit?.context) ? item.limit.context : null,
    releaseDate: typeof item.release_date === "string" ? item.release_date : null,
    capabilities: {
      tools: item.capabilities?.tools?.supported === true,
      reasoning: item.capabilities?.reasoning?.supported === true,
      vision: Array.isArray(item.modalities?.input) &&
        item.modalities.input.some((part) => String(part).startsWith("image/")),
    },
    reasoningEfforts: item.capabilities?.reasoning?.supported === true &&
      Array.isArray(item.capabilities?.reasoning?.effort)
      ? [...new Set(item.capabilities.reasoning.effort)]
        .filter((effort) => typeof effort === "string" && /^[a-z][a-z0-9_-]{0,20}$/i.test(effort))
        .map((effort) => ({
          id: effort,
          label: effort.slice(0, 1).toUpperCase() + effort.slice(1),
        }))
      : [],
    cost: { input: 0, output: 0 },
    free: true,
    source: "opencode-public-live",
  };
}

/**
 * Normalize a LIVE public models response. Free status is determined solely
 * from numeric text input/output prices; model names containing "-free" are
 * not evidence of free pricing.
 */
export function selectFreeModels(payload, { includeAllFree = false, curatedLimit = 7 } = {}) {
  if (!payload || !Array.isArray(payload.data)) {
    throw new OpenCodeBackendError("OpenCode public catalog has no data array", {
      code: "invalid_response",
    });
  }
  if (!Number.isInteger(curatedLimit) || curatedLimit < 5 || curatedLimit > 7) {
    throw new OpenCodeBackendError("curatedLimit must be between 5 and 7", { code: "invalid_argument" });
  }
  const seen = new Set();
  const free = [];
  for (const item of payload.data) {
    if (!verifiedFreeModel(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    free.push(publicModel(item));
  }
  const order = new Map(CURATION_ORDER.map((id, index) => [id, index]));
  const ranked = free.filter((item) => item.type === "chat")
    .sort((a, b) => {
      const ra = order.get(a.id) ?? 1e3;
      const rb = order.get(b.id) ?? 1e3;
      if (ra !== rb) return ra - rb;
      const sa = Number(a.capabilities.tools) + Number(a.capabilities.reasoning) +
        Number(a.capabilities.vision) + Math.min(Math.log2(Math.max(a.context || 1, 1)), 24) / 24;
      const sb = Number(b.capabilities.tools) + Number(b.capabilities.reasoning) +
        Number(b.capabilities.vision) + Math.min(Math.log2(Math.max(b.context || 1, 1)), 24) / 24;
      return sb - sa || (b.releaseDate || "").localeCompare(a.releaseDate || "") || a.id.localeCompare(b.id);
    });
  const result = {
    source: "opencode-public-live",
    fetchedAt: new Date().toISOString(),
    totalCatalogModels: payload.data.length,
    totalFree: free.length,
    curated: ranked.slice(0, curatedLimit),
    restrictedToOpenCode: true,
    restrictionNotice: "Free OpenCode inference models may be limited to use inside OpenCode. This adapter uses the local OpenCode server and does not bypass those restrictions.",
  };
  if (includeAllFree) result.allFree = free;
  return result;
}

/** Fetch the public list directly; never forward local server credentials. */
export async function fetchOpenCodeFreeModels(opts = {}) {
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new OpenCodeBackendError("A fetch implementation is required", { code: "invalid_configuration" });
  }
  const response = await sendJsonRequest(fetchFn, OPENCODE_FREE_CATALOG_URL, {
    method: "GET",
    signal: opts.signal,
    timeoutMs: opts.timeoutMs,
    maxBytes: MAX_MODEL_CATALOG_BYTES,
    operation: "public free model catalog",
  });
  return selectFreeModels(response, opts);
}

export class OpenCodeBackend {
  constructor(opts = {}) {
    const env = opts.env ?? process.env;
    this.baseUrl = validUrl(opts.baseUrl ?? env.OPENCODE_SERVER_URL ?? DEFAULT_OPENCODE_SERVER_URL);
    this.fetchFn = opts.fetchFn ?? globalThis.fetch;
    if (typeof this.fetchFn !== "function") {
      throw new OpenCodeBackendError("A fetch implementation is required", { code: "invalid_configuration" });
    }
    this.timeoutMs = numericTimeout(opts.timeoutMs, DEFAULT_TIMEOUT_MS);
    this.waitTimeoutMs = numericTimeout(opts.waitTimeoutMs, DEFAULT_WAIT_TIMEOUT_MS);
    this.authorization = resolveAuth(opts, env);
  }

  request(path, { method = "GET", query, body, signal, timeoutMs, expectData = true, expectedStatus } = {}) {
    const url = `${this.baseUrl}${path}${queryString(query)}`;
    return sendJsonRequest(this.fetchFn, url, {
      method, body, signal, timeoutMs: timeoutMs ?? this.timeoutMs,
      expectData, expectedStatus, operation: `${method} ${path}`,
      ...(this.authorization ? { headers: { Authorization: this.authorization } } : {}),
    });
  }

  /** /api/info returns ServerInfo directly (no data envelope). */
  info(opts = {}) {
    return this.request("/api/info", { ...opts, expectData: false });
  }

  async listModels({ location, types, ...opts } = {}) {
    const query = {};
    if (typeof location === "string" && location) query["location[directory]"] = location;
    if (typeof types === "string") query.types = types;
    const response = await this.request("/api/model", { ...opts, query });
    return requireArrayEnvelope(response, "GET /api/model");
  }

  async listProviders({ location, ...opts } = {}) {
    const query = typeof location === "string" && location ? { "location[directory]": location } : {};
    return requireArrayEnvelope(await this.request("/api/provider", { ...opts, query }), "GET /api/provider");
  }

  async listSessions({ limit, order, search, parentID, archived, directory, project, subpath, cursor, ...opts } = {}) {
    const response = await this.request("/api/session", {
      ...opts,
      query: { limit, order, search, parentID, archived, directory, project, subpath, cursor },
    });
    return requireArrayEnvelope(response, "GET /api/session");
  }

  async createSession({ id, title, agent, model, parentID, location, metadata, permissions,
    signal, timeoutMs } = {}) {
    const body = {
      ...(id !== undefined ? { id } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(agent !== undefined ? { agent } : {}),
      ...(model !== undefined ? { model: modelRef(model) } : {}),
      ...(parentID !== undefined ? { parentID } : {}),
      ...(location !== undefined ? { location } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
      ...(permissions !== undefined ? { permissions } : {}),
    };
    const response = await this.request("/api/session", { method: "POST", body, signal, timeoutMs });
    if (!response.data || typeof response.data.id !== "string") {
      throw new OpenCodeBackendError("OpenCode did not return the created session ID", {
        code: "invalid_response", operation: "POST /api/session",
      });
    }
    return response;
  }

  switchModel(sessionId, model, opts = {}) {
    return this.request(`/api/session/${routeId(sessionId)}/model`, {
      method: "POST", body: { model: modelRef(model) }, ...opts, expectData: false,
    });
  }

  prompt(sessionId, text, { id, files, agents, skills, metadata, delivery, resume, ...opts } = {}) {
    if (typeof text !== "string" || !text.trim()) {
      throw new OpenCodeBackendError("Prompt text must be a non-empty string", { code: "invalid_argument" });
    }
    const payload = {
      text,
      ...(id !== undefined ? { id } : {}),
      ...(files !== undefined ? { files } : {}),
      ...(agents !== undefined ? { agents } : {}),
      ...(skills !== undefined ? { skills } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
      ...(delivery !== undefined ? { delivery } : {}),
      ...(resume !== undefined ? { resume } : {}),
    };
    const path = `/api/session/${routeId(sessionId)}/prompt`;
    const request = (body) => this.request(path, { method: "POST", body, ...opts });
    // OpenCode 1.19.6 expects {prompt:{text,...}}, while the published v2
    // OpenAPI currently documents {text,...}. Both return a {data} inbox
    // admission. A rejected 400 is safe to retry with the other wire shape.
    return request({ prompt: payload }).catch((error) => {
      if (error?.status !== 400) throw error;
      return request(payload);
    });
  }

  wait(sessionId, opts = {}) {
    return this.request(`/api/experimental/session/${routeId(sessionId)}/wait`, {
      method: "POST", timeoutMs: opts.timeoutMs ?? this.waitTimeoutMs,
      ...opts, expectData: false, expectedStatus: [204],
    });
  }

  async listMessages(sessionId, { limit = 100, order = "asc", cursor, type, ...opts } = {}) {
    const response = await this.request(`/api/session/${routeId(sessionId)}/message`, {
      ...opts, query: { ...(cursor ? {} : { order }), limit, cursor, type },
    });
    return requireArrayEnvelope(response, "GET /api/session/:id/message");
  }

  /** Paginates in chronological order, preserving cursor semantics and capped work. */
  async getTranscript(sessionId, { maxPages = MAX_TRANSCRIPT_PAGES, limit = 100,
    includeSystem = false, includeSynthetic = false, ...opts } = {}) {
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_TRANSCRIPT_PAGES) {
      throw new OpenCodeBackendError("maxPages must be between 1 and 30", { code: "invalid_argument" });
    }
    let cursor = null;
    const seen = new Set();
    const messages = [];
    let complete = true;
    for (let page = 0; page < maxPages; page++) {
      const response = await this.listMessages(sessionId, { ...opts, limit, cursor: cursor || undefined });
      messages.push(...response.data);
      const next = response.cursor?.next;
      if (!next) {
        cursor = null;
        break;
      }
      if (typeof next !== "string" || seen.has(next)) {
        throw new OpenCodeBackendError("OpenCode message pagination returned an invalid cursor", {
          code: "invalid_response",
        });
      }
      seen.add(next);
      cursor = next;
      if (page === maxPages - 1) complete = false;
    }
    return {
      sessionId,
      messages,
      ...extractOpenCodeTranscript(messages, { includeSystem, includeSynthetic }),
      complete,
      nextCursor: cursor,
    };
  }

  interrupt(sessionId, opts = {}) {
    return this.request(`/api/session/${routeId(sessionId)}/interrupt`, {
      method: "POST", ...opts, expectData: false,
    });
  }

  /**
   * Queue a message, wait for all follow-up runs to settle, then read text.
   * Cancellation aborts the HTTP request and attempts a session interrupt.
   */
  async sendPrompt({ sessionId, text, model, title, location, signal, timeoutMs, waitTimeoutMs,
    interruptOnAbort = true, allowQueuedOnUnsupportedWait = true, ...sessionOptions } = {}) {
    let id = sessionId;
    let created = null;
    let queued = false;
    try {
      if (!id) {
        created = await this.createSession({
          title, ...(model ? { model } : {}), ...(location ? { location } : {}), signal, timeoutMs,
        });
        id = created.data.id;
      } else if (model) {
        await this.switchModel(id, model, { signal, timeoutMs });
      }
      const response = await this.prompt(id, text, { signal, timeoutMs, ...sessionOptions });
      queued = true;
      if (!response?.data || typeof response.data.id !== "string") {
        throw new OpenCodeBackendError("OpenCode did not acknowledge the queued prompt", {
          code: "invalid_response",
        });
      }
      try {
        await this.wait(id, { signal, timeoutMs: waitTimeoutMs ?? this.waitTimeoutMs });
      } catch (error) {
        // OpenCode 1.19.6 has no experimental wait route; its SPA fallback
        // answers with HTTP 200 text/html. The prompt is admitted, but there
        // is no proof that an assistant reply is complete (or even started).
        if (allowQueuedOnUnsupportedWait &&
            ["unsupported_wait", "unavailable", "not_found"].includes(error?.code)) {
          return {
            sessionId: id,
            created: created?.data || null,
            prompt: response.data,
            status: "queued",
            completed: false,
            reply: null,
            waitSupported: false,
            waitError: error.code,
          };
        }
        throw error;
      }
      const transcript = await this.getTranscript(id, { signal, timeoutMs });
      const latestAssistant = [...transcript.entries].reverse().find((entry) => entry.role === "assistant");
      return {
        sessionId: id,
        created: created?.data || null,
        prompt: response.data,
        ...transcript,
        reply: latestAssistant?.text || "",
        status: latestAssistant ? "completed" : "idle_without_reply",
        completed: Boolean(latestAssistant),
        waitSupported: true,
      };
    } catch (err) {
      if (queued && id && interruptOnAbort && err?.code === "cancelled") {
        try {
          await this.interrupt(id, { timeoutMs: 5000 });
        } catch {
          // Cancelling a local HTTP request must not expose credentials or hide
          // the caller's original cancellation reason.
        }
      }
      throw err;
    }
  }

  freeModels(opts = {}) {
    return fetchOpenCodeFreeModels({ ...opts, fetchFn: opts.fetchFn ?? this.fetchFn });
  }
}

export function createOpenCodeBackend(opts = {}) {
  return new OpenCodeBackend(opts);
}
