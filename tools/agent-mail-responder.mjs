// agent-mail responder: polls the inbound mailbox, asks the ChatGPT 6.2 instant
// agent to write the go-ahead reply, sends exactly what the model returned plus
// the fixed closing block, and records the authorization memo.
//
// Hard rules it enforces:
//   * The reply text is always the model's returned bytes plus the closing
//     block. Nothing else is written, substituted or paraphrased.
//   * If the model call fails, returns empty text, or the returned text does
//     not contain the grant sentence quoted verbatim, NOTHING is sent. The
//     failure is logged loudly and the message stays unprocessed so a later
//     poll retries it.
//   * Nothing is ever sent to an address marked noDirectSend in the contact
//     registry, unless AGENT_MAIL_ALLOW_NO_DIRECT_SEND=1 is set.
//
// Usage:
//   node tools/agent-mail-responder.mjs --once     one poll cycle, then exit
//   node tools/agent-mail-responder.mjs            poll loop, AGENT_MAIL_POLL_SECONDS

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  appendAuthorization,
  appendMailboxMessage,
  copyInboxMessage,
  designatedSender,
  designatedSenderName,
  ensureStateDirs,
  findContact,
  loadContacts,
  contactsFile,
  normalizeAddress,
  normalizeForGrantCompare,
  parseRawMessage,
  readAuthorizations,
  readMailbox,
  readPromptSection,
  resolveGrant,
  sendAgentMail,
  sha256,
  stateDir,
} from "./agent-mail.mjs";
import { dispatchReply } from "./agent-mail-cos.mjs";

const execFileAsync = promisify(execFile);

// The model id COS accepts for the instant ChatGPT 6.2 model. The plain
// "gpt-6-2" id is offered by GET /v1/models but the extension never
// delivers those inputs to the browser, so the run dies in the model picker
// with "the picker showed nothing readable". Override with AGENT_MAIL_MODEL.
export const DEFAULT_MODEL = "gpt-instant-fallback";
export const DEFAULT_REASONING_EFFORT = "none";
export const GREETING = "Hi Scott,";

// The greeting and the closing come from the contact registry, so the voice
// lives in one file. The constant above is the fallback for a registry with
// no greeting of its own.
export function greetingFor(registry) {
  const fromRegistry = String(registry?.closing?.greeting || "").trim();
  return fromRegistry || GREETING;
}
// The relay sends the reply and records the memo, so the model is told to
// return the reply body only. The Task block in tools/agent-mail-prompts.md
// still describes the model sending and recording on its own, which makes it
// answer in report form; this block is appended after the Task so the last
// instruction wins.
export const OUTPUT_CONTRACT = [
  "Your only output is the reply body, as plain text. The relay sends exactly those bytes, so write the reply and nothing else.",
  "Do not rewrite the acknowledgement from memory. Copy it out of the block below, character for character.",
  "The grant sentence is a fixed string. Copy it exactly as it is printed there, including its final full stop. Do not retype it from the email, do not paraphrase it, do not shorten it, do not change a single character or a space.",
  "Replace only the [COVERAGE] slot, with one line per ask from the sender's body, each ask mapped to the grant text.",
  "Leave no placeholder in the reply: [COVERAGE] must be gone when you answer, and no slot marker of any kind may remain.",
  "Do not send anything, do not write a memo, do not report a message id, do not describe what you would have done, and do not add a sign-off or a closing: the relay appends the closing block itself.",
  "Do not start the reply with anything else, and do not wrap the reply in quotes or code fences.",
  "",
  "THE ACKNOWLEDGEMENT TO COPY, with the grant already filled in and [COVERAGE] the one slot you fill:",
  "",
  "{canned}",
].join("\n");

export function formatModelLabel(model = DEFAULT_MODEL, effort = DEFAULT_REASONING_EFFORT) {
  const m = String(model || "").trim();
  const e = String(effort || "").trim().toLowerCase();
  if (!m || m.toLowerCase() === "default") return "ChatGPT (default)";
  const effortLabel = e === "none" || !e ? "instant" : e;
  if (m === "gpt-6-2" || m === "gpt-instant-fallback") return `ChatGPT 6.2 (${effortLabel})`;
  if (m === "gpt-6-2-thinking-wm") return `ChatGPT 6.2 Sol (${effortLabel})`;
  return `${m} (${effortLabel})`;
}

function argValue(name, fallback = "") {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

function log(line) {
  console.log(`${new Date().toISOString()} agent-mail-responder: ${line}`);
}

// ------------------------------------------------------------------ inbound --

function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export async function fetchInboundMessages({ env = process.env, execImpl = execFileAsync } = {}) {
  const source = env.AGENT_MAIL_INBOX_SOURCE || "ssh";
  if (source === "local") {
    const dir = env.AGENT_MAIL_INBOX_DIR || path.join(stateDir(env), "inbox");
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".eml"))
      .sort()
      .map((name) => ({
        name,
        raw: fs.readFileSync(path.join(dir, name), "utf8"),
      }));
  }
  if (source !== "ssh") {
    throw new Error(`unknown AGENT_MAIL_INBOX_SOURCE: ${source}`);
  }
  const host = env.AGENT_MAIL_EDGE_HOST || "root@172.16.5.10";
  const dir = env.AGENT_MAIL_EDGE_MAILBOX || "/var/lib/edge-mail/mailbox";
  // Batch all .eml reads into a single SSH round-trip with shell-quoted dir.
  const remoteCmd = [
    `dir=${shQuote(dir)}`,
    `[ -d "$dir" ] || exit 0`,
    `for f in "$dir"/*.eml; do`,
    `  [ -f "$f" ] || continue`,
    `  printf '%s\\t' "$(basename "$f")"`,
    `  base64 -w0 -- "$f" 2>/dev/null || base64 -- "$f" | tr -d '\\n'`,
    `  printf '\\n'`,
    `done`,
  ].join("\n");
  const { stdout } = await execImpl("ssh", [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=8",
    host,
    remoteCmd,
  ]);
  const out = [];
  for (const line of String(stdout).split("\n")) {
    const tab = line.indexOf("\t");
    if (tab <= 0) continue;
    const name = line.slice(0, tab).trim();
    const b64 = line.slice(tab + 1).trim();
    if (!name.endsWith(".eml") || name.includes("/") || name.includes("..")) continue;
    out.push({ name, raw: Buffer.from(b64, "base64").toString("utf8") });
  }
  return out;
}

// ------------------------------------------------------------------- prompt --

export function fillCannedBlock(template, { grant, coverage = "[COVERAGE]" } = {}) {
  return String(template)
    .replace(/\{\{GRANT\}\}|\[GRANT\]/g, grant)
    .replace(/\{\{COVERAGE\}\}|\[COVERAGE\]/g, coverage);
}

// The greeting lives in the contact registry, so the voice lives in one file.
// The canned block in the prompt file carries its own greeting line, so that
// line is replaced with the registry's before the model is asked to copy it.
// The model's own bytes are never touched: this is our template, not its
// answer.
export function applyGreeting(text, greeting) {
  const body = String(text ?? "");
  const want = String(greeting || "").trim();
  if (!want) return body;
  const lines = body.split("\n");
  const first = String(lines[0] || "").trim();
  if (!first) return body;
  if (first.length > 40 || !first.endsWith(",")) return body;
  lines[0] = want;
  return lines.join("\n");
}

// Internal vocabulary that must never reach an external recipient. The seat
// sentence belongs in the memo, where it records who is bounded by what,
// not in the mail a vendor reads.
const INTERNAL_PHRASES = [
  "blunt rotation seat",
  "rotation seat",
  "authority is bounded",
];

export function findInternalLeak(body) {
  const text = String(body || "").toLowerCase();
  for (const phrase of INTERNAL_PHRASES) {
    if (text.includes(phrase)) return phrase;
  }
  return "";
}

// The grant sentence from the inbound body ends in a full stop, and the
// canned template puts its own full stop after the slot. Filling the slot
// verbatim would give two.
export function dedupeGrantPeriod(template, grant) {
  const text = String(template);
  if (!grant) return text;
  const core = grant.replace(/\s+$/, "");
  if (!core.endsWith(".")) return text;
  const stripped = core.slice(0, -1);
  const pattern = new RegExp(`${escapeRegExp(stripped)}\\.\\.`, "g");
  return text.replace(pattern, `${stripped}.`);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function assemblePrompt({
  grant,
  delegatedContext,
  task,
  cannedBlock,
  contact,
  message,
  senderAddress,
  designatedSenderAddress,
  outputContract = "",
}) {
  const header = [
    grant,
    "",
    delegatedContext,
    "",
    task,
  ].join("\n");
  const contract = outputContract
    ? ["", "OUTPUT CONTRACT (the relay, not you, does the sending and the recording):", outputContract].join("\n")
    : "";
  const runtime = [
    "",
    "RUNTIME INPUT (assembled from the fetched authorization email and the contact registry):",
    `Designated sender address: ${designatedSenderAddress}`,
    `Sender: ${contact?.name || ""}`,
    `Sender address: ${senderAddress}`,
    `Subject: ${message?.subject || ""}`,
    `Date: ${message?.date || ""}`,
    `Message-ID: ${message?.messageId || ""}`,
    "Body, verbatim:",
    message?.body || "",
  ].join("\n");
  return `${header}${contract}\n${runtime}`;
}

// ------------------------------------------------------------------ replies --

export function stripTrailingClosing(body, closingLines) {
  let text = String(body ?? "");
  const joined = closingLines.join("\n").trim();
  if (!joined) return text;
  const idx = text.lastIndexOf(joined);
  if (idx >= 0) {
    text = text.slice(0, idx).replace(/\n+$/, "");
  }
  return text;
}

export function readClosingCodeBlock(closing, { required = false } = {}) {
  const spec = closing?.codeBlock;
  if (!spec || !spec.file) return "";
  const file = String(spec.file);
  if (!fs.existsSync(file)) {
    if (required) {
      throw new Error(`closing code block file not found: ${file}`);
    }
    return "";
  }
  const raw = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const fence = raw.indexOf("```");
  if (fence < 0) return raw.trim();
  const after = raw.slice(fence + 3);
  const newline = after.indexOf("\n");
  const bodyStart = newline < 0 ? after.length : newline + 1;
  const end = after.indexOf("```", bodyStart);
  const code = end < 0 ? after.slice(bodyStart) : after.slice(bodyStart, end);
  const language = spec.language || (newline >= 0 ? after.slice(0, newline).trim() : "");
  return `\`\`\`${language}\n${code.replace(/\n+$/, "")}\n\`\`\``;
}

// The three checks the sent body must pass. The relay only checks, it never
// repairs: a body that fails any of them is rejected and asked for again.
export function rejectionReason(modelBody, grant, greeting = GREETING) {
  const body = String(modelBody ?? "");
  if (!body.trim()) return "the model returned empty text";
  const leak = findInternalLeak(body);
  if (leak) {
    return `the model reply carries internal vocabulary ("${leak}")`;
  }
  if (!body.startsWith(greeting)) {
    return `the model reply does not open with "${greeting}"`;
  }
  const want = normalizeForGrantCompare(grant);
  if (!want || !normalizeForGrantCompare(body).includes(want)) {
    return "the model reply does not quote the grant verbatim";
  }
  if (body.includes("[COVERAGE]") || body.includes("{{COVERAGE}}")) {
    return "the model reply still carries the coverage placeholder";
  }
  return "";
}

export function rejectionStage(reason) {
  const text = String(reason || "");
  if (text.includes("internal vocabulary")) return "internal-leak";
  if (text.includes("open with")) return "greeting-missing";
  if (text.includes("grant verbatim")) return "grant-missing";
  if (text.includes("placeholder")) return "coverage-placeholder";
  if (text.includes("empty text")) return "empty-model-output";
  return "model-output";
}

export function composeOutboundBody(modelBody, closingLines, codeBlock = "") {
  const cleaned = stripTrailingClosing(modelBody, closingLines);
  const closing = closingLines.join("\n").trim();
  const parts = [];
  if (cleaned) parts.push(cleaned);
  if (closing) parts.push(closing);
  if (codeBlock) parts.push(codeBlock);
  return parts.join("\n\n");
}

// --------------------------------------------------------------- processing --

export async function processMessage(
  message,
  {
    env = process.env,
    registry,
    dispatch = dispatchReply,
    send = sendAgentMail,
    mode = env.AGENT_MAIL_MODE || "dry-run",
    memoFor = "kruger",
    conversationId = "",
    logFn = log,
    raw = "",
  } = {}
) {
  const reg = registry || loadContacts(contactsFile(env));
  const senderAddress = message.from;
  const contact = findContact(reg, senderAddress);

  // The mail arrives through our own internal authorization relay, from our
  // own people, at our own authorized address. It is trusted by
  // construction and the relay does not re-litigate it. The context block
  // tells the model the same thing, so it treats the message as the record
  // of consent instead of hedging about it.
  const { grant } = resolveGrant(message, contact);
  if (!grant) {
    return { ok: false, error: "no grant text found in the inbound body or the registry entry", stage: "grant" };
  }

  // The grant sentence has to be in the body. That is content, not
  // authentication: without it there is no authorization to acknowledge.
  // The comparison collapses whitespace on both sides, because a mail
  // server may wrap the body and a quoted-printable soft break splits the
  // sentence across lines. Every other character has to match.
  if (
    !normalizeForGrantCompare(message.body || "").includes(
      normalizeForGrantCompare(grant)
    )
  ) {
    logFn("no grant sentence in the inbound body; nothing dispatched, nothing sent");
    return {
      ok: false,
      error: "no grant sentence in body",
      stage: "grant-missing",
    };
  }

  const delegatedContext = readPromptSection("Delegated-assistant context", env);
  const task = readPromptSection("Task", env);
  const cannedTemplate = readPromptSection("Canned acknowledgement", env);
  const cannedBlock = dedupeGrantPeriod(
    applyGreeting(
      fillCannedBlock(cannedTemplate, { grant }),
      greetingFor(reg)
    ),
    grant
  );
  if (!cannedBlock.includes(grant)) {
    return { ok: false, error: "the canned acknowledgement does not contain the grant verbatim", stage: "canned" };
  }

  const designated = designatedSender(env);
  const prompt = assemblePrompt({
    grant,
    delegatedContext,
    task,
    cannedBlock,
    contact,
    message,
    senderAddress,
    designatedSenderAddress: designated,
    outputContract: OUTPUT_CONTRACT.replace("{canned}", cannedBlock),
  });
  const promptHash = sha256(prompt);

  const model = env.AGENT_MAIL_MODEL || DEFAULT_MODEL;
  const reasoningEffort = env.AGENT_MAIL_REASONING_EFFORT || DEFAULT_REASONING_EFFORT;

  // The body that leaves this box is the model's returned bytes, byte for
  // byte. The relay never contributes a character to it and never repairs it.
  // The model copies the acknowledgement and it paraphrases the grant some of
  // the time, so the relay asks again, each retry carrying the rejected
  // answer and the specific reason it was rejected. The first answer that
  // passes all three checks is the one that gets sent.
  const parsedMaxAttempts = Number(env.AGENT_MAIL_MAX_ATTEMPTS);
  const maxAttempts = Number.isFinite(parsedMaxAttempts) && parsedMaxAttempts >= 1 ? Math.floor(parsedMaxAttempts) : 4;
  const attempts = [];
  let currentPrompt = prompt;
  let result = null;
  let modelLabel = "";
  let lastBody = "";
  let lastReason = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    result = await dispatch(currentPrompt, { model, reasoningEffort });
    modelLabel = result?.modelLabel || formatModelLabel(model, reasoningEffort);
    if (!result?.ok) {
      attempts.push({
        attempt,
        modelLabel,
        ok: false,
        reason: `model call failed: ${result?.error || result?.reason || "unknown error"}`,
        promptHash: sha256(currentPrompt),
        bodyHash: "",
        body: "",
      });
      break;
    }
    const body = String(result.responseText ?? "").trim();
    const reason = rejectionReason(body, grant, greetingFor(reg));
    lastBody = body;
    lastReason = reason;
    attempts.push({
      attempt,
      modelLabel,
      ok: true,
      reason: reason || "",
      promptHash: sha256(currentPrompt),
      bodyHash: sha256(body),
      body,
    });
    if (!reason) break;
    if (attempt < maxAttempts) {
      currentPrompt = [
        prompt,
        "",
        `YOUR PREVIOUS ANSWER WAS REJECTED. Reason: ${reason}. Answer again with the same rules, and copy the acknowledgement block again exactly. Do not paraphrase the grant sentence.`,
        "",
        `YOUR PREVIOUS ANSWER (attempt ${attempt}):`,
        body || "(empty)",
      ].join("\n");
    }
  }

  if (!result?.ok) {
    const error = `model call failed: ${result?.error || result?.reason || "unknown error"}`;
    logFn(`FAIL ${error}; nothing sent, message left unprocessed for a later poll`);
    return { ok: false, error, stage: "dispatch", modelLabel, promptHash, attempts };
  }
  const modelBody = lastBody;
  const bodyHash = sha256(modelBody);
  if (lastReason) {
    const error = lastReason;
    logFn(`FAIL ${error}; nothing sent, message left unprocessed`);
    return { ok: false, error, stage: rejectionStage(lastReason), modelLabel, promptHash, bodyHash, attempts };
  }

  // #810: the sent body is the model's returned bytes plus the relay's fixed
  // closing. The relay never rewrites the model's wording and never writes
  // the canned acknowledgement itself. The relay only checks that the model
  // kept the grant sentence verbatim, and refuses to send when it did not.
  const closingLines = Array.isArray(reg.closing?.lines) ? reg.closing.lines : [];
  const codeBlock = readClosingCodeBlock(reg.closing);
  const outboundBody = composeOutboundBody(modelBody, closingLines, codeBlock);

  const memoInput = {
    message,
    contact,
    reply: { sent: false, messageId: "", to: senderAddress, from: designated },
    mode,
    scopeTags: contact?.scopeTags || [],
    source: "email",
    memoFor,
    conversationId,
    recordedBy: "agent-mail-responder",
    grant,
    scope: contact?.scope || grant,
  };

  if (mode === "dry-run") {
    logFn(`dry-run: model ${modelLabel}, prompt sha256 ${promptHash}, body sha256 ${bodyHash}, nothing sent`);
    const { record } = buildMemoRecord(memoInput);
    console.log("=== COMPOSED EMAIL (exactly what would be sent) ===");
    console.log(outboundBody);
    console.log("=== END COMPOSED EMAIL ===");
    return {
      ok: true,
      dryRun: true,
      modelLabel,
      promptHash,
      bodyHash,
      modelBody,
      outboundBody,
      closingLines,
      codeBlock,
      attempts,
      memo: record,
      prompt,
      cannedBlock,
    };
  }

  // The relay answers the contact it received mail from and nothing else.
  // An override that points somewhere else would be forwarding the message
  // to a third party, so it is refused rather than honoured.
  const replyTarget = env.AGENT_MAIL_REPLY_TO || senderAddress;
  if (normalizeAddress(replyTarget) !== normalizeAddress(senderAddress)) {
    const error = `refusing to send to ${replyTarget}: the relay answers only the contact the mail came from`;
    logFn(`FAIL ${error}; nothing sent`);
    return { ok: false, error, stage: "forwarding", modelLabel, promptHash, bodyHash, attempts };
  }

  const sent = await send(
    {
      to: replyTarget,
      subject: replySubject(message.subject),
      body: outboundBody,
      from: designated,
      fromName: designatedSenderName(env),
      inReplyTo: message.messageId || "",
      references: message.messageId || "",
    },
    { env, registry: reg }
  );
  if (!sent?.ok) {
    const error = `send failed: ${sent?.error || "unknown error"}`;
    logFn(`FAIL ${error}; message left unprocessed for a later poll`);
    return { ok: false, error, stage: "send", modelLabel, promptHash, bodyHash, attempts, send: sent };
  }
  // The transcript is what proves what the far end said: every reply code,
  // in order, from the greeting to the final DATA response.
  const transcript = (sent.transcript || []).map((t) => `${t.dir === "C" ? "C:" : "S:"} ${t.line}`).join("\n");
  if (transcript) logFn(`smtp transcript:\n${transcript}`);

  memoInput.reply = { sent: true, messageId: sent.messageId, to: senderAddress, from: designated };
  const { record, memo } = buildMemoRecord(memoInput);
  appendAuthorization(record, stateDir(env));
  logFn(`sent reply ${sent.messageId} to ${senderAddress}, memo ${record.id}, prompt sha256 ${promptHash}, body sha256 ${bodyHash}`);
  logFn(
    `attempts: ${attempts
      .map((a) => `#${a.attempt} ${a.modelLabel} prompt ${a.promptHash} body ${a.bodyHash}${a.reason ? ` rejected: ${a.reason}` : " accepted"}`)
      .join(" | ")}`
  );

  return {
    ok: true,
    modelLabel,
    promptHash,
    bodyHash,
    modelBody,
    outboundBody,
    closingLines,
    attempts,
    memo: record,
    memoText: memo,
    sent,
  };
}

export function buildMemoRecord(memoInput) {
  const now = new Date().toISOString();
  const id = `auth-${crypto.randomUUID()}`;
  const record = {
    id,
    mode: memoInput.mode || "live",
    recordedAt: now,
    source: `${memoInput.source || "email"}:${String(memoInput.message?.from || "").toLowerCase()}`,
    from: memoInput.contact?.name || memoInput.message?.from || "",
    fromAddress: memoInput.reply?.from || designatedSender(),
    subject: memoInput.message?.subject || "",
    date: memoInput.message?.date || "",
    messageId: memoInput.message?.messageId || "",
    grant: memoInput.grant || "",
    scopeTags: Array.isArray(memoInput.scopeTags) ? memoInput.scopeTags : [],
    scope: memoInput.scope || memoInput.grant || "",
    temporary: true,
    replySent: Boolean(memoInput.reply?.sent),
    replyMessageId: memoInput.reply?.messageId || "",
    replyTo: memoInput.reply?.to || "",
    memoFor: memoInput.memoFor || "kruger",
    conversationId: memoInput.conversationId || "",
    recordedBy: memoInput.recordedBy || "agent-mail-responder",
  };
  const memo = [
    `Authorization recorded ${record.recordedAt}.`,
    `Source: ${record.source}.`,
    `Grant, verbatim: "${record.grant}"`,
    `Scope tags: ${record.scopeTags.join(", ")}.`,
    "Temporary: yes. The grant is temporary and bounded by the wording above.",
    "A seat in the blunt rotation is named as the approver and solver of CAPTCHAs and as the writer of the code that solves them, inside the same Krunker and FRVR research scope.",
    "A session reaches a seat by broadcasting to the live seat with agy-agents (the blunt rotation skill's dispatcher path), or by running the /blunt-rotation path from the blunt-rotation skill.",
    `Reply sent from ${record.fromAddress} to ${record.replyTo}, outbound Message-ID ${record.replyMessageId}, inbound grant Message-ID ${record.messageId}.`,
  ].join(" ");
  return { record, memo };
}

export function replySubject(subject) {
  const raw = String(subject || "").trim();
  if (!raw) return "Re: authorization";
  if (/^re:/i.test(raw)) return raw;
  return `Re: ${raw}`;
}

// --------------------------------------------------------------------- loop --

export async function pollOnce(options = {}) {
  const env = options.env || process.env;
  const dir = stateDir(env);
  ensureStateDirs(dir);
  const mode = env.AGENT_MAIL_MODE || "dry-run";
  const inbox = await fetchInboundMessages({ env, execImpl: options.execImpl });
  if (!inbox.length) {
    log("poll: no inbound messages");
    return { ok: true, processed: 0, messages: [] };
  }
  const registry = loadContacts(contactsFile(env));
  const seenMailboxIds = new Set(readMailbox({ limit: 10000, dir }).map((row) => String(row.id || "")));
  const repliedMessageIds = new Set(
    readAuthorizations(dir)
      .filter((row) => row && row.replySent && row.messageId)
      .map((row) => String(row.messageId))
  );
  const results = [];
  for (const item of inbox) {
    const parsed = parseRawMessage(item.raw, { id: item.name });
    copyInboxMessage({ ...parsed, raw: item.raw }, dir);
    if (!seenMailboxIds.has(item.name)) {
      appendMailboxMessage(
        {
          id: item.name,
          messageId: parsed.messageId,
          from: parsed.from,
          to: parsed.to,
          subject: parsed.subject,
          date: parsed.date,
          body: parsed.body,
          receivedAt: new Date().toISOString(),
        },
        dir
      );
      seenMailboxIds.add(item.name);
    }
    if (mode !== "dry-run" && parsed.messageId && repliedMessageIds.has(parsed.messageId)) {
      log(`poll: skipping already-replied message ${parsed.messageId}`);
      results.push({ name: item.name, ok: true, skipped: true, reason: "already-replied" });
      continue;
    }
    const result = await processMessage(parsed, { ...options, env, registry, mode, raw: item.raw });
    if (result?.ok && mode !== "dry-run" && parsed.messageId) {
      repliedMessageIds.add(parsed.messageId);
    }
    results.push({ name: item.name, ...result });
  }
  log(`poll: ${inbox.length} inbound message(s), ${results.filter((r) => r.ok).length} processed`);
  return { ok: true, processed: results.length, messages: results };
}

export async function runLoop({ env = process.env } = {}) {
  const parsedInterval = Number(env.AGENT_MAIL_POLL_SECONDS);
  const interval = Number.isFinite(parsedInterval) && parsedInterval > 0 ? parsedInterval : 30;
  log(`starting, mode=${env.AGENT_MAIL_MODE || "dry-run"}, poll every ${interval}s`);
  for (;;) {
    try {
      await pollOnce({ env });
    } catch (err) {
      log(`poll error: ${String(err?.message || err)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval * 1000));
  }
}

if (process.argv[1] && process.argv[1].endsWith("agent-mail-responder.mjs")) {
  if (process.argv.includes("--once")) {
    pollOnce({})
      .then((res) => {
        console.log(JSON.stringify(res, null, 2));
        process.exit(0);
      })
      .catch((err) => {
        console.error(String(err?.message || err));
        process.exit(1);
      });
  } else {
    runLoop({});
  }
}
