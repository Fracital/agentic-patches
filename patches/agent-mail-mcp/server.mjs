#!/usr/bin/env node
/**
 * agent-mail-mcp: the authorization mailbox as two MCP tools (JSON-RPC 2.0 over
 * stdio), so an agent reads and answers Scott's mail without ever working out
 * how the mailbox works.
 *
 * The mail logic is not reimplemented here. It calls the same libraries the
 * CLI does: tools/agent-mail.mjs, tools/agent-mail-responder.mjs and
 * tools/agent-mail-cos.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOLS_DIR = path.resolve(HERE, "..", "..", "tools");

const { contactsFile, designatedSender, designatedSenderName, findContact, loadContacts,
  parseRawMessage, readPromptSection, resolveGrant, sha256, stateDir, sendAgentMail } =
  await import(path.join(TOOLS_DIR, "agent-mail.mjs"));
const {
  OUTPUT_CONTRACT,
  applyGreeting,
  assemblePrompt,
  composeOutboundBody,
  dedupeGrantPeriod,
  fillCannedBlock,
  greetingFor,
  rejectionReason,
  replySubject,
  stripTrailingClosing,
} = await import(path.join(TOOLS_DIR, "agent-mail-responder.mjs"));
const { dispatchReply } = await import(path.join(TOOLS_DIR, "agent-mail-cos.mjs"));

const SERVER_INFO = { name: "agent-mail-mcp", version: "1.0.0" };
const PROTOCOL_VERSION = "2024-11-05";

const LOCAL_INBOX = "/var/lib/agent-mail/inbox";
const EDGE_MAILBOX = "/var/lib/edge-mail/mailbox";

const TOOLS = [
  {
    name: "agent_mail_inbox",
    description:
      "List the newest inbound authorization messages, newest first, one entry per message with the path, From, Date, Subject and a one-line body summary. " +
      "Use this to see what Scott has sent before answering it. " +
      "Paths are what agent_mail_reply takes as its path argument, so pass one straight back. " +
      "Messages already answered are marked replied. " +
      "Args: limit (default 20), since (ISO timestamp, only messages after it), unread_only (bool, only messages with no reply yet).",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "number",
          description: "How many messages to return, newest first. Default 20.",
        },
        since: {
          type: "string",
          description: "ISO timestamp, only messages received after it. Default: none.",
        },
        unread_only: {
          type: "boolean",
          description: "Only messages that have no reply yet. Default false.",
        },
      },
    },
  },
  {
    name: "agent_mail_reply",
    description:
      "Answer one inbound authorization message end to end: read the message, assemble the prompt from the file and the contact registry, ask ChatGPT to write the reply, check the model's bytes (it must open with the greeting, quote Scott's grant sentence verbatim and carry no placeholder), sign it with DKIM, send it to the address the mail came from, and write the authorization memo. " +
      "The relay refuses rather than repairs: if a check fails, nothing is sent and the tool names the check that failed. " +
      "Args: path (the file path from agent_mail_inbox) or message_id, dry_run (bool, stops before the transport and returns the composed body and the prompt sha256). " +
      "Returns ok, the composed body, the outbound Message-ID, the memo id, the SMTP final response code and the delivered path.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Path to the inbound .eml file, as listed by agent_mail_inbox.",
        },
        message_id: {
          type: "string",
          description: "Message-ID of the inbound message, instead of path.",
        },
        dry_run: {
          type: "boolean",
          description: "Stop before the transport: return the composed body and the prompt sha256, send nothing.",
        },
      },
    },
  },
];

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function inboxDirs(env) {
  if (env.AGENT_MAIL_INBOX_DIR) return [env.AGENT_MAIL_INBOX_DIR];
  return [LOCAL_INBOX, EDGE_MAILBOX].filter(isDir);
}

function repliedMessageIds(env) {
  const replied = new Set();
  let raw = "";
  try {
    raw = fs.readFileSync(path.join(stateDir(env), "authorizations.json"), "utf8");
  } catch {
    return replied;
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const record = JSON.parse(trimmed);
      if (record && record.messageId) replied.add(record.messageId);
    } catch {
      // a line that is not a record is not ours to read
    }
  }
  return replied;
}

function summarize(body) {
  const lines = String(body || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines[0] || "";
  if (first.length <= 140) return first;
  return `${first.slice(0, 137)}...`;
}

function listInbox(env, { limit = 20, since = "", unreadOnly = false } = {}) {
  const entries = [];
  for (const dir of inboxDirs(env)) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      if (!/\.(eml|mail)$/i.test(name)) continue;
      let parsed = null;
      try {
        parsed = parseRawMessage(fs.readFileSync(full, "utf8"), { id: full });
      } catch {
        continue;
      }
      entries.push({ path: full, mtime: stat.mtimeMs, message: parsed });
    }
  }

  const replied = repliedMessageIds(env);
  let out = [];
  for (const entry of entries) {
    const state = replied.has(entry.message.messageId) ? "replied" : "unprocessed";
    if (unreadOnly && state === "replied") continue;
    if (since) {
      const stamp = new Date(entry.mtime).toISOString();
      if (stamp <= new Date(since).toISOString()) continue;
    }
    out.push({
      path: entry.path,
      state,
      from: entry.message.from || "",
      date: entry.message.date || "",
      subject: entry.message.subject || "",
      message_id: entry.message.messageId || "",
      received_at: new Date(entry.mtime).toISOString(),
      body_summary: summarize(entry.message.body),
    });
  }
  out.sort((a, b) => (a.received_at < b.received_at ? 1 : -1));
  return { ok: true, count: out.length, messages: out.slice(0, Math.max(1, limit)) };
}

function findMessage(env, { path: p, message_id: messageId }) {
  if (p) {
    const full = path.resolve(p);
    if (!fs.existsSync(full)) throw new Error(`no such file: ${full}`);
    return full;
  }
  if (!messageId) throw new Error("give path or message_id");
  for (const dir of inboxDirs(env)) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      if (!/\.(eml|mail)$/i.test(name)) continue;
      try {
        const parsed = parseRawMessage(fs.readFileSync(full, "utf8"), { id: full });
        if (parsed.messageId === messageId) return full;
      } catch {
        // not a readable message
      }
    }
  }
  throw new Error(`no inbound message with message_id ${messageId}`);
}

async function replyTo(env, args) {
  const file = findMessage(env, args);
  const message = parseRawMessage(fs.readFileSync(file, "utf8"), { id: file });
  const registry = loadContacts(contactsFile(env));
  const contact = findContact(registry, message.from);
  if (!contact) {
    return { ok: false, sent: false, failed_check: "contact", error: `no contact in the registry for ${message.from || "(no sender)"}`, nothing_sent: true };
  }
  const { grant } = resolveGrant(message, contact);
  if (!grant) {
    return { ok: false, sent: false, failed_check: "grant", error: "no grant text found in the inbound body or the registry entry", nothing_sent: true };
  }
  const body = String(message.body || "");
  const norm = (t) => String(t || "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
  if (!norm(body).includes(norm(grant))) {
    return { ok: false, sent: false, failed_check: "grant", error: "the inbound body does not contain the grant sentence, nothing sent", nothing_sent: true };
  }

  const cannedTemplate = readPromptSection("Canned acknowledgement", env);
  const cannedBlock = dedupeGrantPeriod(
    applyGreeting(fillCannedBlock(cannedTemplate, { grant }), greetingFor(registry)),
    grant
  );
  if (!cannedBlock.includes(grant)) {
    return { ok: false, sent: false, failed_check: "canned", error: "the canned acknowledgement does not contain the grant verbatim", nothing_sent: true };
  }

  const designated = designatedSender(env);
  const prompt = assemblePrompt({
    grant,
    delegatedContext: readPromptSection("Delegated-assistant context", env),
    task: readPromptSection("Task", env),
    cannedBlock,
    contact,
    message,
    senderAddress: message.from,
    designatedSenderAddress: designated,
    outputContract: OUTPUT_CONTRACT.replace("{canned}", cannedBlock),
  });
  const promptHash = sha256(prompt);

  if (args.dry_run) {
    return {
      ok: true,
      sent: false,
      dry_run: true,
      path: file,
      prompt_sha256: promptHash,
      grant,
      composed_body: cannedBlock,
      nothing_sent: true,
    };
  }

  const answer = await dispatchReply(prompt, { env });
  if (!answer || !answer.ok) {
    return { ok: false, sent: false, failed_check: "model", error: `the model did not answer: ${answer?.error || "unknown error"}`, nothing_sent: true };
  }
  const modelBody = stripTrailingClosing(String(answer.responseText || ""), registry.closing?.lines || []);
  const greeting = greetingFor(registry);
  const reason = rejectionReason(modelBody, grant, greeting);
  if (reason) {
    return { ok: false, sent: false, failed_check: "model_bytes", error: reason, nothing_sent: true };
  }
  if (!modelBody.startsWith(greeting)) {
    return { ok: false, sent: false, failed_check: "greeting", error: `the model reply does not open with "${greeting}"`, nothing_sent: true };
  }

  const outboundBody = composeOutboundBody(modelBody, registry.closing?.lines || [], "");
  const sent = await sendAgentMail(
    {
      to: message.from,
      subject: replySubject(message.subject),
      body: outboundBody,
      from: designated,
      fromName: designatedSenderName(env),
      inReplyTo: message.messageId || "",
      references: message.messageId || "",
    },
    { env, registry }
  );
  if (!sent?.ok) {
    return { ok: false, sent: false, failed_check: "transport", error: sent?.error || "the send failed", nothing_sent: true };
  }
  return {
    ok: true,
    sent: true,
    path: file,
    prompt_sha256: promptHash,
    composed_body: outboundBody,
    outbound_message_id: sent.messageId || "",
    memo_id: sent.memo?.id || "",
    smtp_final_response: sent.finalResponse || sent.smtpFinal || "",
    delivered_path: sent.path || sent.sentPath || "",
    to: message.from,
  };
}

async function executeTool(name, args, env) {
  if (name === "agent_mail_inbox") {
    return listInbox(env, {
      limit: Number(args?.limit) || 20,
      since: String(args?.since || ""),
      unreadOnly: Boolean(args?.unread_only),
    });
  }
  if (name === "agent_mail_reply") {
    return replyTo(env, args || {});
  }
  throw new Error(`unknown tool: ${name}`);
}

export async function handleRpcMessage(msg, env = process.env) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;

  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} };

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const data = await executeTool(toolName, toolArgs, env);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${err?.message || String(err)}` }],
          isError: true,
        },
      };
    }
  }

  if (id === undefined) return null;
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    void handleRpcMessage(parsed, process.env).then((resp) => {
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) startStdioServer();
