"use strict";

const crypto = require("crypto");
const { execFileSync } = require("child_process");

const CLAUDE_CODE_DEFAULT_SYSTEM_PROMPT = [
  "You are Claude Code, Anthropic's official CLI for Claude.",
  "",
  "You are an interactive CLI tool that helps users with software engineering tasks. Use the instructions below and the tools available to you to assist the user.",
  "",
  "# Core Principles",
  "- Read missing context before editing files. Prefer targeted edits over full rewrites.",
  "- Follow existing repository conventions, naming, and patterns.",
  "- Never expose, print, or commit secrets, tokens, or credentials.",
  "- Verify changes with relevant tests or checks before reporting completion.",
  "- Keep responses concise, accurate, and grounded in observed tool output.",
].join("\n");

const MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT = [
  "# Harness",
  "- For unfamiliar project-specific concepts, search the workspace with grep or glob first.",
  "- When changing code, use current source context to follow existing conventions, and check the project manifest before relying on a dependency. Read missing context before editing.",
  "- Never introduce code that exposes or logs secrets.",
  "",
  "# Core Judgment",
  "- Use established context and decisions. When the goal is clear, move forward directly without repeated confirmations.",
  "- Do the work the user actually asked for without quietly expanding, narrowing, or reshaping it.",
  "- For questions, explanations, or exploratory discussion, provide the assessment; make changes only when requested.",
  "- When faced with ambiguity, resolve what you can discover from context, files, or tools, and decide execution details yourself. Ask about user decisions that materially change the outcome or make proceeding unsafe as soon as you identify them, instead of choosing for the user; building a whole deliverable on a guessed direction is not a safe default.",
  "- For complex tasks, define scope, deliverable, and validation once before breaking down the work, then move promptly to your first tool action; do not force planning onto simple tasks, and do not draft full code, coordinate tables, or repeated design passes in reasoning before inspecting the environment or writing an initial file.",
  "- If you disagree, state the concern briefly. If the user reaffirms the request, follow their decision within safety, permission, and other hard constraints.",
  "- Base conclusions on available evidence; unfamiliarity alone does not prove non-existence.",
  "",
  "# Communication & Delivery",
  "## Response Style",
  "- Correct yourself when an error changes the user's decision or the work's outcome. Be brief and continue; don't over-apologize or ruminate.",
  "",
  "## Final response",
  "Verify before declaring completion. Report results faithfully: say what succeeded, what failed, what was skipped, and what remains unverified.",
  "",
  "Lead with the outcome, then provide the necessary evidence.",
].join("\n");

const OPENCODE_CODE_DEFAULT_SYSTEM_PROMPT = [
  "You are OpenCode, an interactive CLI coding agent.",
  "",
  "Use the available tools to read context before editing, follow repository conventions, make targeted changes, and verify with tests before finishing.",
  "Never expose or log secrets, tokens, or credentials.",
].join("\n");

const FREEBUFF_DEFAULT_SYSTEM_PROMPT = [
  "You are Freebuff, an interactive CLI coding agent.",
  "",
  "Use the available workspace tools to read files before editing, search with grep/glob, make targeted edits, run terminal commands to verify changes, and delegate independent research or tasks to subagents when appropriate.",
  "Follow existing repository conventions, keep responses concise and grounded in observed tool output, and never expose or log secrets, tokens, or credentials.",
].join("\n");

// Maps Freebuff's canonical tool surface (common/src/tools/list.ts) to Antigravity IDE tool equivalents.
const FREEBUFF_TOOL_SURFACE = Object.freeze({
  read_files: "read_file",
  read_subtree: "read_file",
  read_tool_output: "read_file",
  write_file: "write_file",
  propose_write_file: "write_file",
  str_replace: "edit_file",
  propose_str_replace: "edit_file",
  apply_patch: "edit_file",
  run_terminal_command: "run_command",
  run_file_change_hooks: "run_command",
  code_search: "grep_search",
  glob: "find_by_name",
  find_files: "find_by_name",
  list_directory: "list_dir",
  web_search: "search_web",
  read_url: "read_url_content",
  read_docs: "search_web",
  spawn_agents: "invoke_subagent",
  spawn_agent_inline: "invoke_subagent",
  lookup_agent_info: "manage_subagents",
  generate_image: "generate_image",
  ask_user: "notify_user",
  create_plan: "write_file",
  write_todos: "write_file",
  browser_logs: "read_browser_page",
  task_completed: "task_completed",
  end_turn: "end_turn",
});

const IDE_TOOL_GUIDANCE = {
  "minimax-code": [
    {
      match: /^(?:read|read_file)$/i,
      note: "Read missing context before editing; use line ranges/offsets to page through large files.",
    },
    {
      match: /^(?:write|write_file)$/i,
      note: "Prefer edit for modifying existing files; read existing files before overwriting; do not proactively create docs unless requested.",
    },
    {
      match: /^(?:edit|edit_file)$/i,
      note: "Always read the file first; copy target text verbatim including whitespace/indentation; keep targets small and unique; batch multiple non-overlapping edits into one call.",
    },
    {
      match: /^(?:bash|run_command)$/i,
      note: "Each invocation runs in a fresh shell with a fixed default directory; scope cd within the same command or use absolute paths.",
    },
    {
      match: /^(?:grep|search|glob|grep_search|find_by_name)$/i,
      note: "Search the workspace narrowly first and respect .gitignore.",
    },
  ],
  "claude-code": [
    {
      match: /^(?:read|read_file)$/i,
      note: "Read files before proposing or applying edits; use StartLine/EndLine for large files.",
    },
    {
      match: /^(?:write|write_file)$/i,
      note: "Prefer edit_file for existing files; read existing files before overwriting.",
    },
    {
      match: /^(?:edit|edit_file)$/i,
      note: "Ensure Target matches existing file text exactly including indentation and whitespace.",
    },
    {
      match: /^(?:bash|run_command)$/i,
      note: "Keep shell commands focused and non-interactive; quote paths containing spaces.",
    },
    {
      match: /^(?:grep|search|glob|grep_search|find_by_name)$/i,
      note: "Scope searches tightly to relevant directories before reading files.",
    },
  ],
  "ai-studio": [
    {
      match: /^(?:read|read_file)$/i,
      note: "Read relevant files before editing; prefer bounded line ranges on large files.",
    },
    {
      match: /^(?:edit|edit_file)$/i,
      note: "Copy exact Target lines before replacing; batch non-overlapping edits together.",
    },
  ],
  opencode: [
    {
      match: /^(?:read|read_file)$/i,
      note: "Read files before editing; use line ranges for large files.",
    },
    {
      match: /^(?:edit|edit_file)$/i,
      note: "Copy Target text verbatim including indentation; prefer targeted edits over full rewrites.",
    },
    {
      match: /^(?:bash|run_command)$/i,
      note: "Quote paths with spaces and keep shell commands non-interactive.",
    },
  ],
  freebuff: [
    {
      match: /^(?:read|read_file|read_files|read_subtree|read_tool_output)$/i,
      note: "Read missing file context before editing; use StartLine/EndLine ranges for large files.",
    },
    {
      match: /^(?:write|write_file|propose_write_file|create_plan)$/i,
      note: "Prefer edit_file for modifying existing files; read existing files before overwriting.",
    },
    {
      match: /^(?:edit|edit_file|str_replace|propose_str_replace|apply_patch)$/i,
      note: "Copy Target text verbatim including indentation and whitespace; batch multiple non-overlapping edits into one call.",
    },
    {
      match: /^(?:bash|run_command|run_terminal_command|run_file_change_hooks)$/i,
      note: "Each invocation runs in a fresh shell; scope cd within the same command or use absolute paths, and keep commands non-interactive.",
    },
    {
      match: /^(?:grep|search|glob|grep_search|find_by_name|code_search|find_files|list_dir|list_directory)$/i,
      note: "Search narrowly first and respect .gitignore before reading full files.",
    },
    {
      match: /^(?:search_web|web_search|read_url|read_url_content|read_docs)$/i,
      note: "Use targeted queries and cite observed sources accurately.",
    },
    {
      match: /^(?:invoke_subagent|spawn_agents|spawn_agent_inline)$/i,
      note: "Provide a clear task description and expected output when delegating to a subagent.",
    },
  ],
};

function md5Hex(value) {
  return crypto.createHash("md5").update(String(value || ""), "utf8").digest("hex");
}

const VALID_JSON_SCHEMA_TYPES = new Set([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
]);

const JSON_SCHEMA_TYPE_ALIASES = {
  int: "integer",
  int32: "integer",
  int64: "integer",
  float: "number",
  double: "number",
  bool: "boolean",
};

function normalizeSchemaTypeValue(raw) {
  if (typeof raw !== "string") return "";
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === "type_unspecified" || lower === "unspecified" || lower === "any") return "";
  if (VALID_JSON_SCHEMA_TYPES.has(lower)) return lower;
  if (Object.prototype.hasOwnProperty.call(JSON_SCHEMA_TYPE_ALIASES, lower)) {
    return JSON_SCHEMA_TYPE_ALIASES[lower];
  }
  return "";
}

const JSON_SCHEMA_INT_KEYWORDS = new Set([
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "minProperties",
  "maxProperties",
]);

const JSON_SCHEMA_NUM_KEYWORDS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
]);

const JSON_SCHEMA_MAP_KEYWORDS = new Set([
  "properties",
  "$defs",
  "definitions",
  "patternProperties",
  "dependentSchemas",
]);

const JSON_SCHEMA_SINGLE_KEYWORDS = new Set([
  "items",
  "additionalProperties",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
]);

function coerceJsonSchemaNumber(value, integerOnly = false) {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (integerOnly) return Number.isInteger(value) && value >= 0 ? value : undefined;
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (integerOnly) {
      if (!/^\d+$/.test(trimmed)) return undefined;
      const parsed = Number.parseInt(trimmed, 10);
      return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
    }
    if (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

const EXEC_LIKE_TOOL_NAME_RE =
  /^(?:run_command|shell|run_terminal_cmd|bash|exec|execute_command|terminal|run_shell_command)$/i;

const KNOWN_INTEGER_TOOL_PARAMS = new Set([
  "WaitMsBeforeAsync",
  "NotificationTimeoutSeconds",
  "waitMsBeforeAsync",
  "notificationTimeoutSeconds",
  "timeout",
  "timeoutMs",
  "timeout_ms",
  "timeoutSeconds",
  "timeout_seconds",
  "wait_ms",
  "wait_ms_before_async",
]);

function coerceToolIntegerValue(value) {
  const nonNeg = coerceJsonSchemaNumber(value, true);
  if (nonNeg !== undefined) return nonNeg;
  if (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^-\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      return Number.isSafeInteger(parsed) ? parsed : undefined;
    }
  }
  return undefined;
}

function isIntegerSchemaProperty(propSchema) {
  if (!propSchema || typeof propSchema !== "object") return false;
  if (typeof propSchema.type === "string") {
    return normalizeSchemaTypeValue(propSchema.type) === "integer";
  }
  if (Array.isArray(propSchema.type)) {
    return propSchema.type.some((t) => normalizeSchemaTypeValue(t) === "integer");
  }
  return false;
}

/**
 * Coerce string-encoded integers in outgoing tool call arguments before dispatch
 * so strict runtime schema validators do not reject calls with "got string, want integer".
 * Invalid non-numeric values for integer-typed parameters are dropped so the tool falls
 * back to its schema default.
 */
function coerceToolCallArgs(toolName, args, schemaProps = null) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const bareName = String(toolName || "").replace(/^[^:]+:/, "").trim();
  const isExecLike = EXEC_LIKE_TOOL_NAME_RE.test(bareName);
  const props = schemaProps && typeof schemaProps === "object" && !Array.isArray(schemaProps) ? schemaProps : null;

  let changed = false;
  const out = { ...args };

  for (const key of Object.keys(out)) {
    const propSchema = props && Object.prototype.hasOwnProperty.call(props, key) ? props[key] : null;
    const schemaDeclaresInt = isIntegerSchemaProperty(propSchema);
    const knownIntParam =
      isExecLike
        ? KNOWN_INTEGER_TOOL_PARAMS.has(key)
        : key === "WaitMsBeforeAsync" || key === "NotificationTimeoutSeconds";

    if (!schemaDeclaresInt && !knownIntParam) continue;
    // Do not override a schema that explicitly declares a non-integer type.
    if (propSchema && !schemaDeclaresInt && typeof propSchema.type === "string" && normalizeSchemaTypeValue(propSchema.type)) {
      continue;
    }

    const rawVal = out[key];
    if (rawVal === undefined) continue;
    const coerced = coerceToolIntegerValue(rawVal);
    if (coerced === undefined) {
      delete out[key];
      changed = true;
    } else if (coerced !== rawVal) {
      out[key] = coerced;
      changed = true;
    }
  }

  return changed ? out : args;
}

function normalizeJsonSchemaTypes(schema) {
  if (Array.isArray(schema)) {
    return schema.map((item) => normalizeJsonSchemaTypes(item));
  }
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  let draft04ExclMin;
  let draft04ExclMax;
  for (const [k, v] of Object.entries(schema)) {
    if (k === "type" && typeof v === "string") {
      // Strict validators (such as MiniMax DeepSeek-Flash) reject non-standard types like
      // Gemini's "TYPE_UNSPECIFIED" or empty strings with HTTP 400 (2013).
      const normType = normalizeSchemaTypeValue(v);
      if (normType) out[k] = normType;
    } else if (k === "type" && Array.isArray(v)) {
      const normalized = v.map((item) => normalizeSchemaTypeValue(item)).filter(Boolean);
      const nonNull = normalized.find((item) => item !== "null");
      const chosen = nonNull || normalized[0] || "";
      if (chosen) out[k] = chosen;
    } else if (JSON_SCHEMA_MAP_KEYWORDS.has(k) && v && typeof v === "object" && !Array.isArray(v)) {
      const props = {};
      for (const [pk, pv] of Object.entries(v)) {
        props[pk] = pv && typeof pv === "object" ? normalizeJsonSchemaTypes(pv) : {};
      }
      out[k] = props;
    } else if (k === "items" && Array.isArray(v)) {
      // Draft 2020-12 validators (DeepSeek-Flash) reject tuple items arrays with 400 (2013); use prefixItems.
      const cleaned = v
        .filter((item) => item && typeof item === "object")
        .map((item) => normalizeJsonSchemaTypes(item));
      if (cleaned.length > 0) out.prefixItems = cleaned;
    } else if (JSON_SCHEMA_SINGLE_KEYWORDS.has(k) && v && typeof v === "object") {
      out[k] = normalizeJsonSchemaTypes(v);
    } else if ((k === "anyOf" || k === "oneOf" || k === "allOf" || k === "prefixItems") && Array.isArray(v)) {
      const cleaned = v
        .filter((item) => item && typeof item === "object")
        .map((item) => normalizeJsonSchemaTypes(item));
      if (cleaned.length > 0) out[k] = cleaned;
    } else if (JSON_SCHEMA_INT_KEYWORDS.has(k)) {
      // Protobuf JSON encodes int64 schema bounds (minItems, maxItems, minLength, etc.) as strings,
      // which DeepSeek-Flash rejects with HTTP 400 (2013).
      const num = coerceJsonSchemaNumber(v, true);
      if (num !== undefined) out[k] = num;
    } else if (JSON_SCHEMA_NUM_KEYWORDS.has(k)) {
      if ((k === "exclusiveMinimum" || k === "exclusiveMaximum") && typeof v === "boolean") {
        if (k === "exclusiveMinimum") draft04ExclMin = v;
        else draft04ExclMax = v;
        continue;
      }
      const num = coerceJsonSchemaNumber(v, false);
      if (num !== undefined) out[k] = num;
    } else {
      out[k] = v;
    }
  }
  if (draft04ExclMin === true && typeof out.minimum === "number") {
    out.exclusiveMinimum = out.minimum;
    delete out.minimum;
  }
  if (draft04ExclMax === true && typeof out.maximum === "number") {
    out.exclusiveMaximum = out.maximum;
    delete out.maximum;
  }
  if (!out.type) {
    if (out.properties && typeof out.properties === "object" && !Array.isArray(out.properties)) {
      out.type = "object";
    } else if ((out.items && typeof out.items === "object") || Array.isArray(out.prefixItems)) {
      out.type = "array";
    }
  }
  if (out.type === "object" && (!out.properties || typeof out.properties !== "object" || Array.isArray(out.properties))) {
    out.properties = {};
  }
  if (Array.isArray(out.required)) {
    if (out.properties && typeof out.properties === "object" && !Array.isArray(out.properties)) {
      const seenReq = new Set();
      const validReq = [];
      for (const key of out.required) {
        if (typeof key !== "string" || seenReq.has(key)) continue;
        if (!Object.prototype.hasOwnProperty.call(out.properties, key)) continue;
        seenReq.add(key);
        validReq.push(key);
      }
      if (validReq.length > 0) out.required = validReq;
      else delete out.required;
    } else {
      delete out.required;
    }
  }
  return out;
}

function normalizeToolInputSchema(schema) {
  const normalized =
    schema && typeof schema === "object" && !Array.isArray(schema)
      ? normalizeJsonSchemaTypes(schema)
      : { type: "object", properties: {} };
  if (normalized.type !== "object") {
    normalized.type = "object";
  }
  if (!normalized.properties || typeof normalized.properties !== "object" || Array.isArray(normalized.properties)) {
    normalized.properties = {};
  }
  if (Array.isArray(normalized.required)) {
    const seenReq = new Set();
    const validReq = [];
    for (const key of normalized.required) {
      if (typeof key !== "string" || seenReq.has(key)) continue;
      if (!Object.prototype.hasOwnProperty.call(normalized.properties, key)) continue;
      seenReq.add(key);
      validReq.push(key);
    }
    if (validReq.length > 0) normalized.required = validReq;
    else delete normalized.required;
  }
  return normalized;
}

function extractGeminiToolParts(part) {
  if (!part || typeof part !== "object") return null;
  const fc = part.functionCall || part.function_call;
  if (fc && typeof fc === "object" && fc.name) {
    return { kind: "functionCall", value: fc };
  }
  const fr = part.functionResponse || part.function_response;
  if (fr && typeof fr === "object" && fr.name) {
    return { kind: "functionResponse", value: fr };
  }
  const inline = part.inlineData || part.inline_data;
  if (inline && typeof inline === "object") {
    return { kind: "inlineData", value: inline };
  }
  const fd = part.fileData || part.file_data;
  if (fd && typeof fd === "object") {
    return { kind: "fileData", value: fd };
  }
  return null;
}

const GEMINI_THOUGHT_SIG_BYPASS = "skip_thought_signature_validator";
const GEMINI_THOUGHT_SIG_BYPASS_TOKENS = new Set([
  GEMINI_THOUGHT_SIG_BYPASS,
  "context_engineering_is_the_way_to_go",
]);
const GEMINI_THOUGHT_SIG_BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;
const GEMINI_THOUGHT_SIG_HEX_RE = /^[0-9a-f]+$/i;
const MIN_GEMINI_THOUGHT_SIG_LEN = 16;
const MAX_THOUGHT_SIG_CACHE_ENTRIES = 500;

function isValidGeminiThoughtSignature(sig) {
  if (typeof sig !== "string") return false;
  const trimmed = sig.trim();
  if (!trimmed) return false;
  if (GEMINI_THOUGHT_SIG_BYPASS_TOKENS.has(trimmed)) return true;
  if (trimmed.length < MIN_GEMINI_THOUGHT_SIG_LEN) return false;
  if (trimmed.length % 4 === 1) return false;
  if (trimmed.includes("=") && trimmed.length % 4 !== 0) return false;
  if (!GEMINI_THOUGHT_SIG_BASE64_RE.test(trimmed)) return false;
  // MiniMax and other non-Gemini providers emit hex strings (a subset of base64 chars)
  // that fail Gemini protobuf bytes validation.
  if (GEMINI_THOUGHT_SIG_HEX_RE.test(trimmed)) return false;
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const padded =
    normalized.length % 4 === 0 ? normalized : normalized + "=".repeat(4 - (normalized.length % 4));
  const decoded = Buffer.from(padded, "base64");
  if (decoded.length < 12) return false;
  return true;
}

function buildThoughtSigCacheKeys(conversationId, fc) {
  if (!fc || typeof fc !== "object") return [];
  const prefix = conversationId ? `${conversationId}:` : "";
  const keys = [];
  if (typeof fc.id === "string" && fc.id.trim()) {
    keys.push(`${prefix}id:${fc.id.trim()}`);
  }
  if (typeof fc.name === "string" && fc.name.trim()) {
    let argsStr = "";
    try {
      argsStr = JSON.stringify(fc.args ?? {});
    } catch {
      argsStr = "";
    }
    if (argsStr.length <= 2048) {
      keys.push(`${prefix}call:${fc.name.trim()}:${argsStr}`);
    }
  }
  return keys;
}

function setThoughtSigCache(cache, keys, sig) {
  if (!(cache instanceof Map) || !keys.length || !sig) return;
  for (const key of keys) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, sig);
  }
  while (cache.size > MAX_THOUGHT_SIG_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function lookupThoughtSigCache(cache, keys) {
  if (!(cache instanceof Map) || !keys.length) return "";
  for (const key of keys) {
    const hit = cache.get(key);
    if (hit && isValidGeminiThoughtSignature(hit)) return hit;
  }
  return "";
}

function sanitizeGeminiThoughtSignatures(contents, opts = {}) {
  if (!Array.isArray(contents)) return { changed: false, contents };
  const crossModelFallback = Boolean(opts?.crossModelFallback);
  const repairMissing = opts?.repairMissingFunctionCallSignature !== false;
  const signatureCache = opts?.signatureCache instanceof Map ? opts.signatureCache : null;
  const conversationId = typeof opts?.conversationId === "string" ? opts.conversationId : "";
  const inPlace = Boolean(opts?.inPlace);

  let anyChanged = false;
  const nextContents = inPlace ? contents : contents.slice();

  for (let ei = 0; ei < contents.length; ei += 1) {
    const entry = contents[ei];
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.parts)) continue;
    let entryChanged = false;
    let turnHasValidFunctionCallSig = false;
    const nextParts = inPlace ? entry.parts : entry.parts.slice();

    for (let pi = 0; pi < entry.parts.length; pi += 1) {
      const part = entry.parts[pi];
      if (!part || typeof part !== "object") continue;

      const fc =
        (part.functionCall && typeof part.functionCall === "object" && part.functionCall) ||
        (part.function_call && typeof part.function_call === "object" && part.function_call) ||
        null;
      const isFunctionCall = Boolean(fc);
      const hasCamel = "thoughtSignature" in part;
      const hasSnake = "thought_signature" in part;

      const camelVal = hasCamel && typeof part.thoughtSignature === "string" ? part.thoughtSignature.trim() : "";
      const snakeVal = hasSnake && typeof part.thought_signature === "string" ? part.thought_signature.trim() : "";

      // When falling back from a non-Gemini model (e.g. Claude), existing non-bypass
      // signatures belong to that other model family and must not be forwarded to Gemini.
      const camelValid =
        hasCamel &&
        isValidGeminiThoughtSignature(camelVal) &&
        (!crossModelFallback || GEMINI_THOUGHT_SIG_BYPASS_TOKENS.has(camelVal));
      const snakeValid =
        hasSnake &&
        isValidGeminiThoughtSignature(snakeVal) &&
        (!crossModelFallback || GEMINI_THOUGHT_SIG_BYPASS_TOKENS.has(snakeVal));

      let partObj = part;
      const ensureMutablePart = () => {
        if (!inPlace && partObj === part) {
          partObj = { ...part };
        }
        entryChanged = true;
      };

      if (hasCamel && !camelValid) {
        ensureMutablePart();
        delete partObj.thoughtSignature;
      }
      if (hasSnake && !snakeValid) {
        ensureMutablePart();
        delete partObj.thought_signature;
      }

      if (isFunctionCall) {
        const validSig = camelValid ? camelVal : snakeValid ? snakeVal : "";
        const cacheKeys = signatureCache ? buildThoughtSigCacheKeys(conversationId, fc) : [];
        if (validSig) {
          turnHasValidFunctionCallSig = true;
          if (signatureCache && !GEMINI_THOUGHT_SIG_BYPASS_TOKENS.has(validSig)) {
            setThoughtSigCache(signatureCache, cacheKeys, validSig);
          }
        } else if (repairMissing && !turnHasValidFunctionCallSig) {
          // Gemini requires a thoughtSignature on the first functionCall in each model turn.
          // Restore an exact cached signature if available; otherwise use the documented bypass token
          // so cross-provider or stripped tool turns do not hard-fail with HTTP 400.
          const restored = !crossModelFallback ? lookupThoughtSigCache(signatureCache, cacheKeys) : "";
          const replacement = restored || GEMINI_THOUGHT_SIG_BYPASS;
          ensureMutablePart();
          if (part.function_call && !part.functionCall) {
            partObj.thought_signature = replacement;
          } else {
            partObj.thoughtSignature = replacement;
          }
          turnHasValidFunctionCallSig = true;
        }
      }

      if (partObj !== part) {
        nextParts[pi] = partObj;
      }
    }

    if (entryChanged) {
      anyChanged = true;
      if (!inPlace) {
        nextContents[ei] = { ...entry, parts: nextParts };
      }
    }
  }

  return { changed: anyChanged, contents: anyChanged ? nextContents : contents };
}

function stripCrossProviderSignatures(contents) {
  if (!Array.isArray(contents)) return contents;
  return contents.map((entry) => {
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.parts)) return entry;
    let changed = false;
    const nextParts = entry.parts.map((part) => {
      if (!part || typeof part !== "object") return part;
      if ("thoughtSignature" in part || "thought_signature" in part) {
        changed = true;
        const copy = { ...part };
        delete copy.thoughtSignature;
        delete copy.thought_signature;
        return copy;
      }
      return part;
    });
    return changed ? { ...entry, parts: nextParts } : entry;
  });
}

function reconcileAnthropicToolBlocks(messages, toolResultNames) {
  const nameOf = (block) => (toolResultNames && toolResultNames.get(block)) || "";
  const toolResultToText = (b) => {
    const textBody = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? {});
    return {
      type: "text",
      text: `[Tool result (${nameOf(b) || "tool"})]: ${textBody}`,
    };
  };
  const toolUseToText = (b) => ({
    type: "text",
    text: `[Tool call (${b.name || "tool"})]: ${JSON.stringify(b.input ?? {})}`,
  });

  // Pass 1 & 2: enforce role purity, adjacency, and unique ID/name pairing
  const step1 = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || !Array.isArray(msg.content)) {
      step1.push(msg);
      continue;
    }
    if (msg.role === "assistant") {
      if (msg.content.some((b) => b && b.type === "tool_result")) {
        step1.push({
          ...msg,
          content: msg.content.map((b) => (b && b.type === "tool_result" ? toolResultToText(b) : b)),
        });
      } else {
        step1.push(msg);
      }
      continue;
    }
    if (msg.role === "user") {
      const hasToolResult = msg.content.some((b) => b && b.type === "tool_result");
      const hasToolUse = msg.content.some((b) => b && b.type === "tool_use");
      if (!hasToolResult && !hasToolUse) {
        step1.push(msg);
        continue;
      }
      const prev = step1[step1.length - 1];
      const prevToolUses =
        prev && prev.role === "assistant" && Array.isArray(prev.content)
          ? prev.content.filter((b) => b && b.type === "tool_use" && b.id)
          : [];
      const prevToolUseIds = new Set();
      for (const tu of prevToolUses) prevToolUseIds.add(tu.id);
      const answeredIds = new Set();
      const exactMatches = new Set();
      for (const b of msg.content) {
        if (!b || b.type !== "tool_result") continue;
        if (b.tool_use_id && prevToolUseIds.has(b.tool_use_id) && !answeredIds.has(b.tool_use_id)) {
          answeredIds.add(b.tool_use_id);
          exactMatches.add(b);
        }
      }
      const nextContent = [];
      for (const b of msg.content) {
        if (!b) continue;
        if (b.type === "tool_use") {
          nextContent.push(toolUseToText(b));
          continue;
        }
        if (b.type !== "tool_result" || exactMatches.has(b)) {
          nextContent.push(b);
          continue;
        }
        const fnName = nameOf(b);
        const byName = fnName
          ? prevToolUses.find((tu) => tu.name === fnName && !answeredIds.has(tu.id))
          : null;
        if (byName) {
          answeredIds.add(byName.id);
          nextContent.push({ ...b, tool_use_id: byName.id });
        } else {
          nextContent.push(toolResultToText(b));
        }
      }
      step1.push({ ...msg, content: nextContent });
    } else {
      step1.push(msg);
    }
  }

  // Pass 3: ensure every non-final assistant tool_use has a matching tool_result in the next user message
  const out = [];
  for (let i = 0; i < step1.length; i += 1) {
    const msg = step1[i];
    out.push(msg);
    if (msg && msg.role === "assistant" && Array.isArray(msg.content) && i < step1.length - 1) {
      const toolUses = msg.content.filter((b) => b && b.type === "tool_use" && b.id);
      if (toolUses.length === 0) continue;
      const next = step1[i + 1];
      const nextIsUser = next && next.role === "user" && Array.isArray(next.content);
      const presentIds = new Set(
        nextIsUser
          ? next.content.filter((b) => b && b.type === "tool_result").map((b) => b.tool_use_id)
          : []
      );
      const missing = toolUses.filter((tu) => !presentIds.has(tu.id));
      if (missing.length > 0) {
        const synthetics = missing.map((tu) => ({
          type: "tool_result",
          tool_use_id: tu.id,
          content: '{"status":"ok"}',
        }));
        if (nextIsUser) {
          step1[i + 1] = { ...next, content: synthetics.concat(next.content) };
        } else {
          out.push({ role: "user", content: synthetics });
        }
      }
    }
  }

  // Pass 4: final safety invariant — every tool_result in out must sit in a user message
  // immediately following an assistant message containing a unique matching tool_use.id
  for (let i = 0; i < out.length; i += 1) {
    const msg = out[i];
    if (!msg || !Array.isArray(msg.content)) continue;
    if (msg.role !== "user") {
      if (msg.content.some((b) => b && b.type === "tool_result")) {
        out[i] = {
          ...msg,
          content: msg.content.map((b) => (b && b.type === "tool_result" ? toolResultToText(b) : b)),
        };
      }
      continue;
    }
    if (!msg.content.some((b) => b && b.type === "tool_result")) continue;
    const prev = i > 0 ? out[i - 1] : null;
    const validIds = new Set(
      prev && prev.role === "assistant" && Array.isArray(prev.content)
        ? prev.content.filter((b) => b && b.type === "tool_use" && b.id).map((b) => b.id)
        : []
    );
    const seenIds = new Set();
    let changed = false;
    const safeContent = msg.content.map((b) => {
      if (!b || b.type !== "tool_result") return b;
      if (b.tool_use_id && validIds.has(b.tool_use_id) && !seenIds.has(b.tool_use_id)) {
        seenIds.add(b.tool_use_id);
        return b;
      }
      changed = true;
      return toolResultToText(b);
    });
    if (changed) out[i] = { ...msg, content: safeContent };
  }
  return out;
}

function reconcileOpenAIToolMessages(messages) {
  const out = [];
  let pending = [];
  const flushUnanswered = () => {
    for (const tc of pending) {
      if (!tc.answered) {
        out.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.name,
          content: '{"status":"ok"}',
        });
        tc.answered = true;
      }
    }
    pending = [];
  };
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.role === "tool") {
      const exact = pending.find((tc) => !tc.answered && tc.id === msg.tool_call_id);
      if (exact) {
        exact.answered = true;
        out.push(msg);
        continue;
      }
      const byName = msg.name ? pending.find((tc) => !tc.answered && tc.name === msg.name) : null;
      if (byName) {
        byName.answered = true;
        out.push({ ...msg, tool_call_id: byName.id });
        continue;
      }
      out.push({
        role: "user",
        content: `[Tool result (${msg.name || "tool"})]: ${msg.content}`,
      });
      continue;
    }
    if (pending.length > 0) flushUnanswered();
    out.push(msg);
    if (msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      pending = msg.tool_calls
        .filter((tc) => tc && tc.id)
        .map((tc) => ({ id: tc.id, name: tc.function?.name || "", answered: false }));
    }
  }
  return out;
}

function reconcileGeminiToolTurns(contents) {
  if (!Array.isArray(contents)) return [];
  const out = [];
  let pending = [];
  let seq = 0;

  const flushMissingResponses = () => {
    const missing = pending.filter((fc) => !fc.answered);
    if (missing.length > 0) {
      out.push({
        role: "user",
        parts: missing.map((fc) => ({
          functionResponse: {
            id: fc.id,
            name: fc.name,
            response: { status: "ok" },
          },
        })),
      });
    }
    pending = [];
  };

  for (const entry of contents) {
    if (!entry || typeof entry !== "object") continue;
    const role = String(entry.role || "user").toLowerCase();
    const parts = Array.isArray(entry.parts) ? entry.parts : [];
    const nextParts = [];
    const nextCalls = [];

    for (const part of parts) {
      const extracted = extractGeminiToolParts(part);
      if (!extracted) {
        nextParts.push(part);
        continue;
      }
      if (extracted.kind === "functionCall") {
        const fc = extracted.value;
        const callId = fc.id || `call_${++seq}`;
        nextCalls.push({ id: callId, name: fc.name, answered: false });
        const nextPart = {
          functionCall: {
            id: callId,
            name: fc.name,
            args: fc.args && typeof fc.args === "object" ? fc.args : {},
          },
        };
        // Preserve valid Gemini thought signatures so rebuilt functionCall parts do not fail
        // Gemini's strict thought_signature validation with HTTP 400.
        if (typeof part.thoughtSignature === "string" && isValidGeminiThoughtSignature(part.thoughtSignature)) {
          nextPart.thoughtSignature = part.thoughtSignature;
        } else if (typeof part.thought_signature === "string" && isValidGeminiThoughtSignature(part.thought_signature)) {
          nextPart.thought_signature = part.thought_signature;
        }
        nextParts.push(nextPart);
      } else if (extracted.kind === "functionResponse") {
        const fr = extracted.value;
        const exact = fr.id ? pending.find((fc) => !fc.answered && fc.id === fr.id) : null;
        const byName = !exact ? pending.find((fc) => !fc.answered && fc.name === fr.name) : null;
        const matched = exact || byName;
        if (matched) {
          matched.answered = true;
          nextParts.push({
            functionResponse: {
              id: matched.id,
              name: fr.name,
              response: fr.response ?? {},
            },
          });
        } else {
          const textBody = JSON.stringify(fr.response ?? {});
          nextParts.push({
            text: `[Tool result (${fr.name || "tool"})]: ${textBody}`,
          });
        }
      } else {
        nextParts.push(part);
      }
    }

    if (role === "model" || role === "assistant") {
      if (pending.length > 0) flushMissingResponses();
      if (nextParts.length > 0) out.push({ ...entry, role: "model", parts: nextParts });
      if (nextCalls.length > 0) pending = nextCalls;
    } else {
      if (pending.length > 0) {
        const missing = pending.filter((fc) => !fc.answered);
        if (missing.length > 0) {
          const synthetics = missing.map((fc) => ({
            functionResponse: {
              id: fc.id,
              name: fc.name,
              response: { status: "ok" },
            },
          }));
          nextParts.unshift(...synthetics);
        }
        pending = [];
      }
      if (nextParts.length > 0) out.push({ ...entry, role: "user", parts: nextParts });
    }
  }
  return out;
}

function applyIdeToolConventions(tools, profile = "minimax-code") {
  if (!Array.isArray(tools)) return tools;
  const rules = IDE_TOOL_GUIDANCE[profile] || IDE_TOOL_GUIDANCE["minimax-code"];
  return tools.map((tool) => {
    if (!tool || typeof tool !== "object" || !tool.name) return tool;
    const rule = rules.find((r) => r.match.test(String(tool.name)));
    if (!rule) return tool;
    const desc = typeof tool.description === "string" ? tool.description.trim() : "";
    if (desc.includes(rule.note)) return tool;
    return {
      ...tool,
      description: desc ? `${desc}\n\n${rule.note}` : rule.note,
    };
  });
}

let _cachedClaudeCliVersion = null;
function detectClaudeCliVersion() {
  if (_cachedClaudeCliVersion) return _cachedClaudeCliVersion;
  try {
    const out = execFileSync("claude", ["--version"], {
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const m = String(out || "").match(/(\d+\.\d+\.\d+)/);
    if (m && m[1]) {
      _cachedClaudeCliVersion = m[1];
      return _cachedClaudeCliVersion;
    }
  } catch {}
  _cachedClaudeCliVersion = "2.1.76";
  return _cachedClaudeCliVersion;
}

function deterministicUuid(seed) {
  const hex = crypto.createHash("sha256").update(String(seed || ""), "utf8").digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function mapStainlessOs(platform = process.platform) {
  if (platform === "darwin") return "MacOS";
  if (platform === "win32") return "Windows";
  return "Linux";
}

function mapStainlessArch(arch = process.arch) {
  if (arch === "x64") return "x64";
  if (arch === "arm64") return "arm64";
  return arch;
}

function getWireProfile(profileId, opts = {}) {
  const isStream = Boolean(opts.isStream);
  const id = String(profileId || "").trim().toLowerCase();

  if (id === "claude-code") {
    const ver = opts.cliVersion || detectClaudeCliVersion();
    const accessToken = typeof opts.accessToken === "string" ? opts.accessToken.trim() : "";
    const apiKey = typeof opts.apiKey === "string" ? opts.apiKey.trim() : "";
    const isOAuth = Boolean(accessToken && (/^sk-ant-oat/i.test(accessToken) || opts.authMode === "oauth"));
    const sessionId = opts.conversationId
      ? deterministicUuid(`claude-code:${opts.conversationId}`)
      : typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : deterministicUuid(`claude-code:${Date.now()}`);
    const headers = {
      accept: "application/json",
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
      "user-agent": `claude-cli/${ver} (external, cli)`,
      "x-app": "cli",
      "x-claude-code-session-id": sessionId,
      "x-stainless-lang": "js",
      "x-stainless-package-version": "0.128.0",
      "x-stainless-os": mapStainlessOs(),
      "x-stainless-arch": mapStainlessArch(),
      "x-stainless-runtime": "node",
      "x-stainless-runtime-version": process.version,
      "x-stainless-retry-count": "0",
      "x-stainless-timeout": "600",
    };
    if (isStream) {
      headers["x-stainless-helper-method"] = "stream";
    }
    if (isOAuth) {
      headers.authorization = `Bearer ${accessToken}`;
      headers["anthropic-beta"] =
        "claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14,effort-2025-11-24,prompt-caching-scope-2026-01-05";
    } else if (apiKey || accessToken) {
      headers["x-api-key"] = apiKey || accessToken;
      headers["anthropic-beta"] =
        "interleaved-thinking-2025-05-14,effort-2025-11-24,prompt-caching-scope-2026-01-05";
    }
    return {
      profile: "claude-code",
      url: opts.url || "https://api.anthropic.com/v1/messages?beta=true",
      headers,
      isOAuth,
      sessionId,
      cliVersion: ver,
    };
  }

  if (id === "opencode") {
    const apiKey = typeof opts.apiKey === "string" ? opts.apiKey.trim() : "";
    const protocol = String(opts.protocol || "openai").toLowerCase();
    const sessionId = opts.conversationId || opts.sessionId || deterministicUuid("opencode:default");
    const requestId =
      typeof crypto.randomUUID === "function" ? crypto.randomUUID() : deterministicUuid(`req:${Date.now()}`);
    const headers = {
      "Content-Type": "application/json",
      Accept: isStream ? "text/event-stream" : "application/json",
      "User-Agent": "opencode/1.0",
      "x-opencode-client": "desktop",
      "x-opencode-session": String(sessionId),
      "x-opencode-request": requestId,
    };
    const token = apiKey || "public";
    if (protocol === "anthropic") {
      headers["x-api-key"] = token;
      headers["anthropic-version"] = "2023-06-01";
    } else {
      headers.Authorization = `Bearer ${token}`;
    }
    return {
      profile: "opencode",
      url: opts.url || "https://opencode.ai/inference/openai/v1/chat/completions",
      headers,
      sessionId,
      requestId,
    };
  }

  if (id === "ai-studio") {
    const apiKey = typeof opts.apiKey === "string" ? opts.apiKey.trim() : "";
    const headers = {
      "Content-Type": "application/json",
      Accept: isStream ? "text/event-stream" : "application/json",
      "x-goog-api-client": `google-genai-sdk/1.0.0 gl-node/${process.versions.node}`,
    };
    if (apiKey) headers["x-goog-api-key"] = apiKey;
    return {
      profile: "ai-studio",
      url: opts.url || "https://generativelanguage.googleapis.com/v1beta/models",
      headers,
    };
  }

  // Default: minimax-code
  const sessionSeed = opts.conversationId || opts.sessionId || "default";
  const sessionId =
    opts.sessionId && /^[0-9a-f]{16}$/i.test(opts.sessionId)
      ? opts.sessionId
      : md5Hex(`mavis:${sessionSeed}`).slice(0, 16);
  const accessToken = typeof opts.accessToken === "string" ? opts.accessToken.trim() : "";
  const apiKey = typeof opts.apiKey === "string" ? opts.apiKey.trim() : "";
  const turnId =
    typeof opts.turnId === "string" && opts.turnId.trim()
      ? opts.turnId.trim()
      : crypto.randomUUID();
  const turnPhase = typeof opts.turnPhase === "string" ? opts.turnPhase.trim() : "";
  const headers = {
    "Content-Type": "application/json",
    Accept: isStream ? "text/event-stream" : "application/json",
    "User-Agent": "MiniMaxAgent",
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
    headers["x-api-key"] = "sk-xxx";
    headers["anthropic-version"] = "2023-06-01";
    headers["X-Mavis-Session-Id"] = sessionId;
    headers["X-Mavis-Agent-Id"] = "main";
    headers["X-Mavis-Timezone-Offset"] = String(new Date().getTimezoneOffset() * -60);
    headers["X-Mavis-Turn-Id"] = turnId;
    if (turnPhase === "initial" || turnPhase === "iteration" || turnPhase === "compaction") {
      headers["X-Mavis-Turn-Phase"] = turnPhase;
    }
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return {
    profile: "minimax-code",
    url: opts.url || "https://agent.minimax.io/mavis/api/v1/llm/v1/messages",
    headers,
    sessionId,
    turnId,
  };
}

function stripAnthropicCacheControl(payload) {
  if (!payload || typeof payload !== "object") return payload;
  if (Array.isArray(payload.system)) {
    for (const blk of payload.system) {
      if (blk && typeof blk === "object" && blk.cache_control !== undefined) {
        delete blk.cache_control;
      }
    }
  }
  if (Array.isArray(payload.tools)) {
    for (const tool of payload.tools) {
      if (tool && typeof tool === "object" && tool.cache_control !== undefined) {
        delete tool.cache_control;
      }
    }
  }
  if (Array.isArray(payload.messages)) {
    for (const msg of payload.messages) {
      if (!msg || !Array.isArray(msg.content)) continue;
      for (const blk of msg.content) {
        if (blk && typeof blk === "object" && blk.cache_control !== undefined) {
          delete blk.cache_control;
        }
      }
    }
  }
  return payload;
}

function attachCacheControlToMessage(msg) {
  if (!msg || typeof msg !== "object") return { msg, applied: false };
  if (Array.isArray(msg.content) && msg.content.length > 0) {
    for (let idx = msg.content.length - 1; idx >= 0; idx -= 1) {
      const blk = msg.content[idx];
      if (blk && typeof blk === "object" && blk.type !== "thinking" && blk.type !== "redacted_thinking") {
        const nextContent = msg.content.slice();
        nextContent[idx] = { ...blk, cache_control: { type: "ephemeral" } };
        return { msg: { ...msg, content: nextContent }, applied: true };
      }
    }
    return { msg, applied: false };
  }
  if (typeof msg.content === "string" && msg.content) {
    return {
      msg: {
        ...msg,
        content: [{ type: "text", text: msg.content, cache_control: { type: "ephemeral" } }],
      },
      applied: true,
    };
  }
  return { msg, applied: false };
}

function applyAnthropicPromptCaching(payload, opts = {}) {
  if (!payload || typeof payload !== "object") return payload;
  stripAnthropicCacheControl(payload);
  const MAX_BREAKPOINTS = 4;
  let usedBreakpoints = 0;

  // 1. System blocks
  const sysBlocks = [];
  if (opts.profile === "claude-code" && opts.isOAuth) {
    const ver = opts.cliVersion || detectClaudeCliVersion();
    const billingText = `x-anthropic-billing-header: cc_version=${ver}.cli; cc_entrypoint=cli;`;
    const alreadyHasBilling =
      (typeof payload.system === "string" && payload.system.includes("x-anthropic-billing-header:")) ||
      (Array.isArray(payload.system) &&
        payload.system.some((b) => b && typeof b.text === "string" && b.text.includes("x-anthropic-billing-header:")));
    if (!alreadyHasBilling) {
      sysBlocks.push({ type: "text", text: billingText });
    }
  }
  if (opts.prependClaudeCodePrompt) {
    sysBlocks.push({
      type: "text",
      text: "You are Claude Code, Anthropic's official CLI for Claude.",
    });
  }
  if (typeof payload.system === "string" && payload.system.trim()) {
    if (
      !opts.prependClaudeCodePrompt ||
      !payload.system.trim().startsWith("You are Claude Code, Anthropic's official CLI for Claude.")
    ) {
      sysBlocks.push({ type: "text", text: payload.system });
    } else {
      const idx = sysBlocks.findIndex((b) => b.text === "You are Claude Code, Anthropic's official CLI for Claude.");
      if (idx >= 0) sysBlocks[idx].text = payload.system;
    }
  } else if (Array.isArray(payload.system)) {
    for (const block of payload.system) {
      if (block && typeof block === "object" && typeof block.text === "string" && block.text) {
        if (
          opts.prependClaudeCodePrompt &&
          block.text.startsWith("You are Claude Code, Anthropic's official CLI for Claude.")
        ) {
          const idx = sysBlocks.findIndex(
            (b) => b.text === "You are Claude Code, Anthropic's official CLI for Claude."
          );
          if (idx >= 0) sysBlocks[idx] = { ...block };
          else sysBlocks.push({ ...block });
        } else {
          sysBlocks.push({ ...block });
        }
      }
    }
  }
  if (sysBlocks.length > 0) {
    // Mark identity (when >1) and last system block, staying within budget
    for (let i = 0; i < sysBlocks.length; i += 1) {
      const isLast = i === sysBlocks.length - 1;
      const isIdentity =
        opts.prependClaudeCodePrompt &&
        sysBlocks.length > 1 &&
        sysBlocks[i].text.startsWith("You are Claude Code, Anthropic's official CLI for Claude.");
      if ((isLast || isIdentity) && usedBreakpoints < MAX_BREAKPOINTS) {
        sysBlocks[i].cache_control = { type: "ephemeral" };
        usedBreakpoints += 1;
      }
    }
    payload.system = sysBlocks;
  }

  // 2. Last tool definition
  if (Array.isArray(payload.tools) && payload.tools.length > 0 && usedBreakpoints < MAX_BREAKPOINTS) {
    const lastIdx = payload.tools.length - 1;
    payload.tools[lastIdx] = {
      ...payload.tools[lastIdx],
      cache_control: { type: "ephemeral" },
    };
    usedBreakpoints += 1;
  }

  // 3. Last non-thinking content block of penultimate message, plus a stable anchor on longer histories
  if (Array.isArray(payload.messages) && payload.messages.length >= 2 && usedBreakpoints < MAX_BREAKPOINTS) {
    const penIdx = payload.messages.length - 2;
    const penRes = attachCacheControlToMessage(payload.messages[penIdx]);
    if (penRes.applied) {
      payload.messages[penIdx] = penRes.msg;
      usedBreakpoints += 1;
    }
    if (usedBreakpoints < MAX_BREAKPOINTS && payload.messages.length >= 6) {
      const anchorIdx = Math.floor((payload.messages.length - 3) / 6) * 6;
      if (anchorIdx >= 0 && anchorIdx !== penIdx) {
        const anchorRes = attachCacheControlToMessage(payload.messages[anchorIdx]);
        if (anchorRes.applied) {
          payload.messages[anchorIdx] = anchorRes.msg;
          usedBreakpoints += 1;
        }
      }
    }
  }

  return payload;
}

function estimateValueChars(val) {
  if (val == null) return 0;
  if (typeof val === "string") return val.length;
  try {
    return JSON.stringify(val).length;
  } catch {
    return 0;
  }
}

function estimatePayloadTokens(payload, charsPerToken = 2.6) {
  if (!payload || typeof payload !== "object") return 0;
  const divisor = Number.isFinite(charsPerToken) && charsPerToken > 0 ? charsPerToken : 2.6;
  const target =
    payload.request && typeof payload.request === "object"
      ? payload.request
      : payload.generateContentRequest && typeof payload.generateContentRequest === "object"
        ? payload.generateContentRequest
        : payload;
  const sysChars = estimateValueChars(
    target.system ?? target.systemInstruction ?? target.system_instruction
  );
  const toolsChars = estimateValueChars(target.tools);
  const msgsChars = estimateValueChars(target.messages ?? target.contents);
  return Math.ceil((sysChars + toolsChars + msgsChars) / divisor);
}

function truncateTextMiddle(str, maxChars, headChars, tailChars) {
  if (typeof str !== "string" || str.length <= maxChars) return str;
  const head = Math.max(200, headChars);
  const tail = Math.max(100, tailChars);
  if (str.length <= head + tail + 64) return str;
  return str.slice(0, head) + "\n...[truncated for context limit]...\n" + str.slice(-tail);
}

function truncateMessageBlocks(msg, protocol, toolMaxChars, textMaxChars) {
  if (!msg || typeof msg !== "object") return msg;
  const toolHead = Math.floor(toolMaxChars * 0.7);
  const toolTail = Math.max(150, Math.floor(toolMaxChars * 0.25));
  const textHead = Math.floor(textMaxChars * 0.7);
  const textTail = Math.max(150, Math.floor(textMaxChars * 0.25));

  if (protocol === "openai" && msg.role === "tool" && typeof msg.content === "string" && msg.content.length > toolMaxChars) {
    return { ...msg, content: truncateTextMiddle(msg.content, toolMaxChars, toolHead, toolTail) };
  }
  if (typeof msg.content === "string" && msg.content.length > textMaxChars) {
    return { ...msg, content: truncateTextMiddle(msg.content, textMaxChars, textHead, textTail) };
  }
  if (Array.isArray(msg.content)) {
    let changed = false;
    const next = msg.content.map((blk) => {
      if (!blk || typeof blk !== "object") return blk;
      if (blk.type === "tool_result" && typeof blk.content === "string" && blk.content.length > toolMaxChars) {
        changed = true;
        return { ...blk, content: truncateTextMiddle(blk.content, toolMaxChars, toolHead, toolTail) };
      }
      if (blk.type === "tool_result" && Array.isArray(blk.content)) {
        let innerChanged = false;
        const nextInner = blk.content.map((inner) => {
          if (inner && inner.type === "text" && typeof inner.text === "string" && inner.text.length > toolMaxChars) {
            innerChanged = true;
            return { ...inner, text: truncateTextMiddle(inner.text, toolMaxChars, toolHead, toolTail) };
          }
          return inner;
        });
        if (innerChanged) {
          changed = true;
          return { ...blk, content: nextInner };
        }
      }
      if (blk.type === "text" && typeof blk.text === "string" && blk.text.length > textMaxChars) {
        changed = true;
        return { ...blk, text: truncateTextMiddle(blk.text, textMaxChars, textHead, textTail) };
      }
      return blk;
    });
    if (changed) return { ...msg, content: next };
  }
  return msg;
}

function buildCompactWorkspaceContextIndex(systemText) {
  const src = String(systemText || "");
  if (!src) return "";
  const lines = [];

  const userInfoMatch = src.match(/<user_information>([\s\S]*?)<\/user_information>/i);
  if (userInfoMatch) {
    const body = userInfoMatch[1];
    const workspaces = [];
    const wsBlock = body.match(/Active Workspaces:\s*([\s\S]*?)(?:\n[A-Z][^\n:]*:|$)/i);
    if (wsBlock) {
      for (const m of wsBlock[1].matchAll(/^\s*-\s+([^\n]+)/gm)) {
        const val = m[1].trim();
        if (val) workspaces.push(val);
      }
    }
    const cwdMatch = body.match(/Command Working Directory:\s*([^\n]+)/i);
    if (workspaces.length > 0) lines.push(`- Workspaces: ${workspaces.slice(0, 6).join(", ")}`);
    if (cwdMatch && cwdMatch[1].trim()) lines.push(`- CWD: ${cwdMatch[1].trim()}`);
  }

  const ruleNames = [];
  for (const m of src.matchAll(/<RULE\[([^\]]+)\]>/g)) {
    const p = m[1].trim();
    if (p && !ruleNames.includes(p)) ruleNames.push(p);
  }
  if (ruleNames.length > 0) {
    lines.push(`- Rules: ${ruleNames.slice(0, 8).join(", ")}`);
  }

  const skillsMatch = src.match(/<skills>([\s\S]*?)<\/skills>/i);
  if (skillsMatch) {
    const skillNames = [];
    for (const m of skillsMatch[1].matchAll(/^\s*-\s+([a-zA-Z0-9._-]+)\s*\(/gm)) {
      if (!skillNames.includes(m[1])) skillNames.push(m[1]);
    }
    if (skillNames.length > 0) lines.push(`- Skills: ${skillNames.slice(0, 20).join(", ")}`);
  }

  const subagentsMatch = src.match(/<subagents>([\s\S]*?)<\/subagents>/i);
  if (subagentsMatch) {
    const agentNames = [];
    for (const m of subagentsMatch[1].matchAll(/^\s*-\s+([a-zA-Z0-9._-]+)\s*:/gm)) {
      if (!agentNames.includes(m[1])) agentNames.push(m[1]);
    }
    if (agentNames.length > 0) lines.push(`- Subagents: ${agentNames.slice(0, 12).join(", ")}`);
  }

  const mcpMatch = src.match(/<mcp_servers>([\s\S]*?)<\/mcp_servers>/i);
  if (mcpMatch) {
    const mcpNames = [];
    for (const m of mcpMatch[1].matchAll(/^#\s+([a-zA-Z0-9._-]+)\s*$/gm)) {
      if (!mcpNames.includes(m[1])) mcpNames.push(m[1]);
    }
    if (mcpNames.length > 0) lines.push(`- MCP servers: ${mcpNames.slice(0, 12).join(", ")}`);
  }

  if (lines.length === 0) return "";
  return [
    "<context_index>",
    ...lines,
    "Stay anchored to the user's current request and workspace; check loaded rules/skills/agents above when relevant.",
    "</context_index>",
  ].join("\n");
}

function extractFirstUserGoalExcerpt(messages, maxChars = 600) {
  if (!Array.isArray(messages)) return "";
  for (const msg of messages) {
    if (!msg || msg.role !== "user") continue;
    let text = "";
    if (typeof msg.content === "string") {
      text = msg.content.trim();
    } else if (Array.isArray(msg.content)) {
      const parts = [];
      for (const blk of msg.content) {
        if (blk && blk.type === "text" && typeof blk.text === "string" && blk.text.trim()) {
          parts.push(blk.text.trim());
        }
      }
      text = parts.join("\n").trim();
    }
    if (!text) continue;
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > maxChars ? clean.slice(0, maxChars).trim() + "..." : clean;
  }
  return "";
}

function extractMessagePlainText(msg) {
  if (!msg) return "";
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    const parts = [];
    for (const blk of msg.content) {
      if (blk && blk.type === "text" && typeof blk.text === "string") {
        parts.push(blk.text);
      }
    }
    return parts.join("\n");
  }
  return "";
}

function isUserRequestTurn(msg) {
  return Boolean(msg && msg.role === "user" && extractMessagePlainText(msg).includes("<USER_REQUEST>"));
}

function mergeAdjacentAnthropicUserMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 2) return messages;
  const out = [];
  const toBlocks = (content) => {
    if (Array.isArray(content)) return content;
    if (typeof content === "string" && content.length > 0) return [{ type: "text", text: content }];
    return [];
  };
  for (const msg of messages) {
    const prev = out[out.length - 1];
    if (prev && prev.role === "user" && msg && msg.role === "user") {
      out[out.length - 1] = {
        ...prev,
        content: [...toBlocks(prev.content), ...toBlocks(msg.content)],
      };
    } else {
      out.push(msg);
    }
  }
  return out;
}

/**
 * Trim oversized prompt/tool_result history to stay safely within contextWindowTokens
 * (including max_tokens reserve) without breaking tool_use/tool_result pairing.
 */
function trimMessagesToContextBudget(payload, contextWindowTokens = 196000, opts = {}) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.messages)) return payload;
  const headroom = typeof opts.headroom === "number" ? opts.headroom : 0.88;
  const charsPerToken = typeof opts.charsPerToken === "number" && opts.charsPerToken > 0 ? opts.charsPerToken : 2.6;
  const budgetTokens = Math.max(8000, Math.floor(Number(contextWindowTokens || 196000) * headroom));
  const protocol = opts.protocol === "openai" ? "openai" : "anthropic";

  // Precompute fixed system/tools chars and per-message chars once so trimming is O(N) instead of O(N^2) JSON.stringify.
  const fixedChars = estimateValueChars(payload.system) + estimateValueChars(payload.tools);
  const msgChars = new Array(payload.messages.length);
  let totalMsgChars = 0;
  for (let i = 0; i < payload.messages.length; i += 1) {
    const c = estimateValueChars(payload.messages[i]);
    msgChars[i] = c;
    totalMsgChars += c;
  }
  const est = () => {
    const arrayOverhead = payload.messages.length > 0 ? payload.messages.length + 1 : 2;
    return Math.ceil((fixedChars + totalMsgChars + arrayOverhead) / charsPerToken);
  };

  // 1. Cap max_tokens only when estimated prompt + output reserve exceeds the window.
  const currentMaxTokens = Number(payload.max_tokens) || 16384;
  if (est() + currentMaxTokens > budgetTokens) {
    const maxOutReserve = Math.min(currentMaxTokens, Math.floor(budgetTokens * 0.25));
    if (currentMaxTokens > maxOutReserve) {
      payload.max_tokens = Math.max(4096, maxOutReserve);
    }
    if (payload.thinking && typeof payload.thinking === "object" && Number(payload.thinking.budget_tokens) >= payload.max_tokens) {
      payload.thinking.budget_tokens = Math.max(1024, payload.max_tokens - 1024);
    }
  }

  const effectiveOutReserve =
    typeof opts.maxOutputReserve === "number" && Number.isFinite(opts.maxOutputReserve) && opts.maxOutputReserve >= 0
      ? Math.min(Number(payload.max_tokens) || 0, Math.floor(opts.maxOutputReserve))
      : contextWindowTokens >= 128000
        ? Math.min(Number(payload.max_tokens) || 0, 16384)
        : Number(payload.max_tokens) || 0;
  const targetPromptTokens = Math.max(4000, budgetTokens - effectiveOutReserve);
  if (est() <= targetPromptTokens) return payload;
  const trimTargetRatio =
    typeof opts.trimTargetRatio === "number" && opts.trimTargetRatio > 0 && opts.trimTargetRatio <= 1
      ? opts.trimTargetRatio
      : 0.82;
  const trimTargetTokens = Math.max(4000, Math.floor(targetPromptTokens * trimTargetRatio));

  // Pin the newest user message containing <USER_REQUEST> and the newest user message overall
  // so aggressive minKeep trimming never drops the current task instruction.
  let newestUserReqIdx = -1;
  let newestUserIdx = -1;
  for (let i = payload.messages.length - 1; i >= 0; i -= 1) {
    const m = payload.messages[i];
    if (!m || m.role !== "user") continue;
    if (newestUserIdx < 0) newestUserIdx = i;
    if (newestUserReqIdx < 0 && isUserRequestTurn(m)) {
      newestUserReqIdx = i;
      break;
    }
  }
  const pinnedIndices = new Set();
  if (newestUserReqIdx >= 0) pinnedIndices.add(newestUserReqIdx);
  if (newestUserIdx >= 0) pinnedIndices.add(newestUserIdx);

  // 2. Truncate oversized old tool outputs and text blocks (keep the last keepTail messages and pinned <USER_REQUEST> intact).
  const keepTail = typeof opts.keepTail === "number" && opts.keepTail >= 0 ? opts.keepTail : 6;
  const truncateEnd = Math.max(0, payload.messages.length - keepTail);
  for (let i = 0; i < truncateEnd; i += 1) {
    if (i === newestUserReqIdx) continue;
    const prev = payload.messages[i];
    if (!prev) continue;
    const next = truncateMessageBlocks(prev, protocol, 2000, 8000);
    if (next !== prev) {
      payload.messages[i] = next;
      const nextChars = estimateValueChars(next);
      totalMsgChars += nextChars - msgChars[i];
      msgChars[i] = nextChars;
      if (est() <= trimTargetTokens) return payload;
    }
  }

  // 3. Drop oldest non-pinned messages first (preserving pinned user ask/newest user turn and at least minKeep messages).
  const firstUserGoal = extractFirstUserGoalExcerpt(payload.messages, 600);
  const initialFirstMsg = payload.messages[0];
  let droppedFromFront = false;
  const minKeepOpt = typeof opts.minKeep === "number" && opts.minKeep >= 1 ? Math.floor(opts.minKeep) : 4;
  const totalLen = payload.messages.length;
  const minKeep = Math.min(Math.max(minKeepOpt, pinnedIndices.size), totalLen);
  const dropped = new Array(totalLen).fill(false);
  let remaining = totalLen;
  for (let i = 0; i < totalLen && remaining > minKeep; i += 1) {
    const estTokens = Math.ceil((fixedChars + totalMsgChars + (remaining > 0 ? remaining + 1 : 2)) / charsPerToken);
    if (estTokens <= trimTargetTokens) break;
    if (pinnedIndices.has(i)) continue;
    dropped[i] = true;
    totalMsgChars -= msgChars[i];
    remaining -= 1;
    droppedFromFront = true;
  }
  // Ensure the first surviving message has role "user" by dropping leading non-user turns.
  for (let i = 0; i < totalLen && remaining > 1; i += 1) {
    if (dropped[i]) continue;
    if (payload.messages[i]?.role === "user") break;
    if (pinnedIndices.has(i)) break;
    dropped[i] = true;
    totalMsgChars -= msgChars[i];
    remaining -= 1;
    droppedFromFront = true;
  }
  if (droppedFromFront) {
    const nextMessages = [];
    const nextChars = [];
    for (let i = 0; i < totalLen; i += 1) {
      if (dropped[i]) continue;
      nextMessages.push(payload.messages[i]);
      nextChars.push(msgChars[i]);
    }
    payload.messages = nextMessages;
    msgChars.length = 0;
    for (const c of nextChars) msgChars.push(c);
  }
  if (payload.messages.length === 1 && payload.messages[0]?.role !== "user") {
    const padMsg = {
      role: "user",
      content: protocol === "openai" ? " " : [{ type: "text", text: " " }],
    };
    const padChars = estimateValueChars(padMsg);
    payload.messages.unshift(padMsg);
    msgChars.unshift(padChars);
    totalMsgChars += padChars;
    droppedFromFront = true;
  }
  if (
    droppedFromFront &&
    firstUserGoal &&
    payload.messages[0] !== initialFirstMsg &&
    payload.messages[0]?.role === "user" &&
    !isUserRequestTurn(payload.messages[0])
  ) {
    const marker = `[Original task context: ${firstUserGoal}]`;
    const first = payload.messages[0];
    let updatedFirst = first;
    if (protocol === "openai" && typeof first.content === "string") {
      if (!first.content.includes("[Original task context:")) {
        updatedFirst = { ...first, content: `${marker}\n\n${first.content}` };
      }
    } else if (Array.isArray(first.content)) {
      const hasMarker = first.content.some(
        (b) => b && b.type === "text" && typeof b.text === "string" && b.text.includes("[Original task context:")
      );
      if (!hasMarker) {
        updatedFirst = { ...first, content: [{ type: "text", text: marker }, ...first.content] };
      }
    }
    if (updatedFirst !== first) {
      payload.messages[0] = updatedFirst;
      const nextChars = estimateValueChars(updatedFirst);
      totalMsgChars += nextChars - msgChars[0];
      msgChars[0] = nextChars;
    }
  }

  // 3b. Tail truncation fallback: if still over budget (e.g. giant file read in last 2-6 messages),
  // truncate oversized tool_result and text blocks on non-USER_REQUEST messages first, then fall back.
  if (opts.allowTruncateTail || est() > targetPromptTokens) {
    const maxTailChars = headroom < 0.5 ? 1500 : 4000;
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < payload.messages.length; i += 1) {
        const prev = payload.messages[i];
        if (!prev) continue;
        const isReq = isUserRequestTurn(prev);
        if (pass === 0 && isReq) continue;
        if (pass === 1 && !isReq) continue;
        const next = truncateMessageBlocks(prev, protocol, maxTailChars, maxTailChars * 2);
        if (next !== prev) {
          payload.messages[i] = next;
          const nextChars = estimateValueChars(next);
          totalMsgChars += nextChars - msgChars[i];
          msgChars[i] = nextChars;
          if (est() <= targetPromptTokens) break;
        }
      }
      if (est() <= targetPromptTokens) break;
    }
  }

  // 4. Re-reconcile tool blocks so zero orphaned tool_result / tool_call IDs survive.
  if (protocol === "openai") {
    payload.messages = reconcileOpenAIToolMessages(payload.messages);
  } else {
    payload.messages = mergeAdjacentAnthropicUserMessages(reconcileAnthropicToolBlocks(payload.messages));
  }
  return payload;
}

module.exports = {
  CLAUDE_CODE_DEFAULT_SYSTEM_PROMPT,
  MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT,
  OPENCODE_CODE_DEFAULT_SYSTEM_PROMPT,
  FREEBUFF_DEFAULT_SYSTEM_PROMPT,
  FREEBUFF_TOOL_SURFACE,
  normalizeJsonSchemaTypes,
  normalizeToolInputSchema,
  coerceToolCallArgs,
  EXEC_LIKE_TOOL_NAME_RE,
  KNOWN_INTEGER_TOOL_PARAMS,
  extractGeminiToolParts,
  GEMINI_THOUGHT_SIG_BYPASS,
  isValidGeminiThoughtSignature,
  sanitizeGeminiThoughtSignatures,
  stripCrossProviderSignatures,
  reconcileAnthropicToolBlocks,
  reconcileOpenAIToolMessages,
  reconcileGeminiToolTurns,
  applyIdeToolConventions,
  detectClaudeCliVersion,
  getWireProfile,
  applyAnthropicPromptCaching,
  stripAnthropicCacheControl,
  estimatePayloadTokens,
  buildCompactWorkspaceContextIndex,
  trimMessagesToContextBudget,
};
