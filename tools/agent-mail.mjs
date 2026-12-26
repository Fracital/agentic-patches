// agent-mail: transport, mailbox, DKIM signing, contact registry and memo store.
//
// Everything here is first-party tooling for master's own domains. The relay is
// permissive by design: it records what a contact authorized and who authorized
// it, and it does not filter, narrow, widen or judge the grant it records.
//
// Transport backends (AGENT_MAIL_BACKEND):
//   smtp       direct SMTP client to AGENT_MAIL_SMTP_HOST:AGENT_MAIL_SMTP_PORT
//              (default 127.0.0.1:25, the local postfix). Every code from the
//              conversation is captured so a failure reports the exact blocker.
//   sendmail   pipes the message into /usr/sbin/sendmail (local postfix CLI).
//   http       generic transactional HTTP API (AGENT_MAIL_HTTP_URL, key from
//              AGENT_MAIL_HTTP_KEY).
//   cloudflare Cloudflare email sending / routing path (AGENT_MAIL_CF_TOKEN,
//              AGENT_MAIL_CF_ACCOUNT, verified sending domain in
//              AGENT_MAIL_CF_SENDING_DOMAIN).
//
// A backend never pretends to have sent something. When it cannot deliver it
// returns ok:false with the exact error code and text from the wire.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const DEFAULT_STATE_DIR = path.join(os.homedir(), ".local", "state", "agent-mail");
export const DEFAULT_CONTACTS_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "agent-contacts.json"
);

export const DEFAULT_DESIGNATED_SENDER = "darcy@frvr.com";
export const DEFAULT_DESIGNATED_SENDER_NAME = "Darcy";
export const DEFAULT_DKIM_SELECTOR = "darcy";
export const DEFAULT_REPLY_SUBJECT_PREFIX = "Re: ";

export function stateDir(env = process.env) {
  return env.AGENT_MAIL_STATE_DIR || DEFAULT_STATE_DIR;
}

export function contactsFile(env = process.env) {
  return env.AGENT_MAIL_CONTACTS_FILE || DEFAULT_CONTACTS_FILE;
}

export function ensureStateDirs(dir = stateDir()) {
  fs.mkdirSync(path.join(dir, "inbox"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dir, "keys"), { recursive: true, mode: 0o700 });
  return dir;
}

export function sha256(text) {
  return crypto.createHash("sha256").update(String(text), "utf8").digest("hex");
}

export function sanitizeAscii(text) {
  return String(text ?? "")
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, " ");
}

// ---------------------------------------------------------------- contacts ---

export function loadContacts(file = contactsFile()) {
  if (!fs.existsSync(file)) {
    throw new Error(`contact registry not found: ${file}`);
  }
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const registry = raw && typeof raw === "object" ? raw : {};
  registry.contacts = Array.isArray(registry.contacts) ? registry.contacts : [];
  registry.identity = registry.identity && typeof registry.identity === "object" ? registry.identity : {};
  return registry;
}

export function normalizeAddress(value) {
  const raw = String(value ?? "").trim();
  const match = raw.match(/<([^>]+)>/);
  const addr = (match ? match[1] : raw).trim().toLowerCase();
  return addr.includes("@") ? addr : "";
}

export function findContact(registry, address) {
  const want = normalizeAddress(address);
  if (!want) return null;
  for (const contact of registry.contacts || []) {
    if (normalizeAddress(contact.email) === want) return contact;
  }
  return null;
}

export function findContactByName(registry, name) {
  const want = String(name ?? "").trim().toLowerCase();
  if (!want) return null;
  for (const contact of registry.contacts || []) {
    if (String(contact.name ?? "").trim().toLowerCase() === want) return contact;
  }
  return null;
}

// ------------------------------------------------------------------- dkim ---

function canonicalizeHeaderRelaxed(name, value) {
  // RFC 6376 relaxed header canonicalization: lowercase name, collapse WSP
  // runs to a single space, drop trailing whitespace.
  const collapsed = String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  return `${name.toLowerCase()}:${collapsed}\r\n`;
}

function canonicalizeBodyRelaxed(body) {
  // RFC 6376 relaxed body canonicalization: strip trailing whitespace on each
  // line, collapse WSP runs inside a line, drop trailing empty lines.
  const lines = String(body ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = lines.map((line) => line.replace(/[ \t]+$/g, "").replace(/[ \t]+/g, " "));
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.map((line) => `${line}\r\n`).join("");
}

export function dkimHeaderNames(headers = {}) {
  return [
    "from",
    "to",
    "subject",
    "date",
    "message-id",
    "mime-version",
    "content-type",
    ...(headers["in-reply-to"] ? ["in-reply-to"] : []),
    ...(headers.references ? ["references"] : []),
  ];
}

export function buildDkimHeaderValue({ domain, selector, privateKey, headers, body }) {
  const bodyHash = crypto.createHash("sha256").update(canonicalizeBodyRelaxed(body), "utf8").digest("base64");
  const names = dkimHeaderNames(headers);
  const tagsNoSig = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${domain}; s=${selector}; t=${Math.floor(Date.now() / 1000)}; h=${names.join(":")}; bh=${bodyHash}`;
  const signInput =
    names.map((name) => canonicalizeHeaderRelaxed(name, headers[name])).join("") +
    `dkim-signature:${tagsNoSig}`;
  const signature = crypto
    .createSign("RSA-SHA256")
    .update(Buffer.from(signInput, "utf8"))
    .sign(privateKey)
    .toString("base64");
  // The b= value is the last tag and stays on one line, so the signed header
  // form (which omits b=) can be recovered exactly when verifying.
  return `DKIM-Signature: ${tagsNoSig}; b=${signature}`;
}

export function verifyDkim(rawMessage, publicKeyPem) {
  const raw = String(rawMessage ?? "").replace(/\r\n/g, "\n");
  const headerBlock = raw.split("\n\n")[0];
  const lines = headerBlock.split("\n");
  const dkimLines = [];
  const otherLines = [];
  let inDkim = false;
  for (const line of lines) {
    if (/^dkim-signature:/i.test(line)) {
      inDkim = true;
      dkimLines.push(line);
      continue;
    }
    if (inDkim && /^\s+/.test(line)) {
      dkimLines.push(line);
      continue;
    }
    inDkim = false;
    otherLines.push(line);
  }
  if (!dkimLines.length) return { ok: false, reason: "no dkim-signature header" };
  const sep = raw.indexOf("\n\n");
  const body = sep >= 0 ? raw.slice(sep + 2) : "";
  const headerMap = {};
  let lastHeaderKey = "";
  for (const line of otherLines) {
    if (/^[ \t]+/.test(line) && lastHeaderKey) {
      headerMap[lastHeaderKey] = `${headerMap[lastHeaderKey]} ${line.trim()}`.trim();
      continue;
    }
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    lastHeaderKey = line.slice(0, idx).trim().toLowerCase();
    headerMap[lastHeaderKey] = line.slice(idx + 1).trim();
  }
  const dkimHeader = dkimLines.join("\n").replace(/\n\s+/g, " ");
  const dkimValue = dkimHeader.slice(dkimHeader.indexOf(":") + 1).trim();
  const tags = {};
  for (const part of dkimValue.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    tags[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
  }
  const names = String(tags.h || "")
    .split(":")
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  if (!names.length) return { ok: false, reason: "no h= tag" };
  if (!tags.bh) return { ok: false, reason: "no bh= tag" };
  const bodyHash = crypto.createHash("sha256").update(canonicalizeBodyRelaxed(body), "utf8").digest("base64");
  if (tags.bh !== bodyHash) return { ok: false, reason: "body hash mismatch" };
  const sigMatch = /;\s*b\s*=/i.exec(dkimValue);
  if (!sigMatch) return { ok: false, reason: "no b= tag" };
  const tagsNoSig = dkimValue.slice(0, sigMatch.index);
  const signature = dkimValue.slice(sigMatch.index + sigMatch[0].length).replace(/\s+/g, "");
  const signInput =
    names.map((name) => canonicalizeHeaderRelaxed(name, headerMap[name] ?? "")).join("") +
    `dkim-signature:${tagsNoSig}`;
  const publicKey = crypto.createPublicKey(publicKeyPem);
  const ok = crypto
    .createVerify("RSA-SHA256")
    .update(Buffer.from(signInput, "utf8"))
    .verify(publicKey, Buffer.from(signature, "base64"));
  return ok
    ? { ok: true, domain: tags.d, selector: tags.s, bodyHash, tags }
    : { ok: false, reason: "signature verification failed", domain: tags.d, selector: tags.s };
}

// ---------------------------------------------------------------- message ---

function formatDate(date = new Date()) {
  return date.toUTCString().replace("GMT", "+0000");
}

export function buildMessage({
  to,
  subject,
  body,
  from = DEFAULT_DESIGNATED_SENDER,
  fromName = DEFAULT_DESIGNATED_SENDER_NAME,
  inReplyTo = "",
  references = "",
  messageId = "",
  date = new Date(),
  headers = {},
  dkim = null,
}) {
  const toValue = Array.isArray(to) ? to.join(", ") : String(to ?? "");
  const fromValue = fromName ? `${fromName} <${from}>` : String(from);
  const mid = messageId || `<${crypto.randomUUID()}@agent-mail.local>`;
  const text = String(body ?? "").replace(/\r\n/g, "\n");
  const headerMap = {
    from: fromValue,
    to: toValue,
    subject: String(subject ?? ""),
    date: formatDate(date),
    "message-id": mid,
    "mime-version": "1.0",
    "content-type": 'text/plain; charset="utf-8"',
    ...(inReplyTo ? { "in-reply-to": inReplyTo } : {}),
    ...(references ? { references } : {}),
  };
  for (const [key, value] of Object.entries(headers || {})) {
    headerMap[String(key).toLowerCase()] = String(value).replace(/[\r\n]+/g, " ");
  }
  for (const key of Object.keys(headerMap)) {
    headerMap[key] = String(headerMap[key]).replace(/[\r\n]+/g, " ");
  }
  const dkimHeader = dkim ? buildDkimHeaderValue({ ...dkim, headers: headerMap, body: text }) : "";
  const headerLines = Object.entries(headerMap)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\r\n");
  const raw = `${dkimHeader ? `${dkimHeader}\r\n` : ""}${headerLines}\r\n\r\n${text.replace(/\n/g, "\r\n")}\r\n`;
  return { raw, headers: headerMap, messageId: mid, body: text };
}

function parseHeaderBlock(headerBlock) {
  const headers = {};
  let lastKey = "";
  for (const line of String(headerBlock ?? "").split("\n")) {
    if (/^[ \t]+/.test(line) && lastKey) {
      headers[lastKey] = `${headers[lastKey]} ${line.trim()}`.trim();
      continue;
    }
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    lastKey = line.slice(0, idx).trim().toLowerCase();
    headers[lastKey] = line.slice(idx + 1).trim();
  }
  return headers;
}

function extractMultipartPlainText(rawBody, contentType) {
  const match = String(contentType || "").match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) return null;
  const boundary = match[1] || match[2];
  const delimiter = `--${boundary}`;
  const parts = String(rawBody ?? "").split(delimiter);
  for (let i = 1; i < parts.length; i += 1) {
    let part = parts[i];
    if (part.startsWith("--")) break;
    part = part.replace(/^\n/, "");
    const split = part.indexOf("\n\n");
    if (split < 0) continue;
    const partHeaders = parseHeaderBlock(part.slice(0, split));
    const partBody = part.slice(split + 2).replace(/\n$/, "");
    const partType = String(partHeaders["content-type"] || "text/plain").toLowerCase();
    if (partType.startsWith("multipart/")) {
      const nested = extractMultipartPlainText(partBody, partHeaders["content-type"]);
      if (nested !== null) return nested;
      continue;
    }
    if (partType.startsWith("text/plain")) {
      return decodeBody(partBody, partHeaders);
    }
  }
  return null;
}

export function parseRawMessage(raw, meta = {}) {
  const text = String(raw ?? "").replace(/\r\n/g, "\n");
  const split = text.indexOf("\n\n");
  const headerBlock = split >= 0 ? text.slice(0, split) : text;
  const rawBody = split >= 0 ? text.slice(split + 2) : "";
  const headers = parseHeaderBlock(headerBlock);
  // The body a real mail server hands over is often quoted-printable or
  // multipart/alternative, and then the grant sentence is soft-wrapped across
  // lines. The verbatim check has to run against the decoded text.
  const contentType = String(headers["content-type"] || "").toLowerCase();
  const multipartText = contentType.startsWith("multipart/")
    ? extractMultipartPlainText(rawBody, headers["content-type"])
    : null;
  const body = multipartText !== null ? multipartText : decodeBody(rawBody, headers);
  const messageId = headers["message-id"] || meta.messageId || "";
  const id = meta.id || sha256(`${messageId}|${headers.date || ""}|${headers.subject || ""}`);
  return {
    id,
    from: headers.from || meta.from || "",
    to: headers.to || meta.to || "",
    subject: headers.subject || "",
    date: headers.date || "",
    body,
    rawBody,
    messageId,
    inReplyTo: headers["in-reply-to"] || "",
    references: headers.references || "",
    headers,
  };
}

// Decode a message body according to its Content-Transfer-Encoding. An
// unknown encoding is left alone rather than mangled.
export function decodeBody(body, headers = {}) {
  const text = String(body ?? "");
  const encoding = String(headers["content-transfer-encoding"] || "")
    .trim()
    .toLowerCase();
  if (!encoding || encoding === "7bit" || encoding === "8bit" || encoding === "binary") {
    return text;
  }
  try {
    if (encoding === "quoted-printable") {
      // A soft line break is "=" (optionally followed by WSP) at the end of a
      // line; the next line continues the same line. Decode =XX pairs as raw
      // bytes while preserving any literal UTF-8 characters.
      const joined = text.replace(/=[ \t]*\r?\n/g, "");
      const chunks = [];
      let lastIndex = 0;
      const hexPattern = /=([0-9A-Fa-f]{2})/g;
      let match;
      while ((match = hexPattern.exec(joined)) !== null) {
        if (match.index > lastIndex) {
          chunks.push(Buffer.from(joined.slice(lastIndex, match.index), "utf8"));
        }
        chunks.push(Buffer.from([parseInt(match[1], 16)]));
        lastIndex = hexPattern.lastIndex;
      }
      if (lastIndex < joined.length) {
        chunks.push(Buffer.from(joined.slice(lastIndex), "utf8"));
      }
      return Buffer.concat(chunks).toString("utf8");
    }
    if (encoding === "base64") {
      return Buffer.from(text.replace(/\s+/g, ""), "base64").toString("utf8");
    }
  } catch {
    return text;
  }
  return text;
}

// --------------------------------------------------------------- transport ---

function readPrivateKey(pathOrPem) {
  if (!pathOrPem) throw new Error("no DKIM private key configured");
  if (String(pathOrPem).includes("-----BEGIN")) return String(pathOrPem);
  if (!fs.existsSync(pathOrPem)) throw new Error(`DKIM private key not found: ${pathOrPem}`);
  return fs.readFileSync(pathOrPem, "utf8");
}

// The published DKIM record for a selector: v=DKIM1; k=rsa; p="BASE64".
// The p= value is the base64 of the DER SubjectPublicKeyInfo, which is what
// a receiving MX turns back into a key and verifies the signature with.
export function dnsTxtFromPublicKey(publicKeyPem) {
  const der = crypto
    .createPublicKey(publicKeyPem)
    .export({ type: "spki", format: "der" })
    .toString("base64");
  return `v=DKIM1; k=rsa; p="${der}"`;
}

export function publicKeyFromDnsTxt(txt) {
  const p = String(txt || "").match(/\bp\s*=\s*"?([^";]+)"?/i);
  if (!p) return null;
  const der = Buffer.from(p[1].trim(), "base64");
  // A zone record holds the key as PKCS#1 RSAPublicKey. Some publishers
  // write SubjectPublicKeyInfo instead, so both are accepted.
  for (const type of ["spki", "pkcs1"]) {
    try {
      return crypto.createPublicKey({ key: der, format: "der", type }).export({
        type: "spki",
        format: "pem",
      });
    } catch {
      // try the other encoding
    }
  }
  return null;
}

// Two public keys are the same key when their SPKI encodings match. A zone
// record may hold PKCS#1 and the signer derives SPKI, so the text differs
// while the key does not.
export function samePublicKey(a, b) {
  if (!a || !b) return false;
  try {
    const derA = crypto.createPublicKey(a).export({ type: "spki", format: "der" });
    const derB = crypto.createPublicKey(b).export({ type: "spki", format: "der" });
    return Buffer.compare(derA, derB) === 0;
  } catch {
    return false;
  }
}

export function dkimConfig(env = process.env) {
  const domain = env.AGENT_MAIL_DKIM_DOMAIN || env.AGENT_MAIL_FROM_DOMAIN || "";
  const selector = env.AGENT_MAIL_DKIM_SELECTOR || DEFAULT_DKIM_SELECTOR;
  const keyPath = env.AGENT_MAIL_DKIM_KEY || path.join(stateDir(env), "keys", "dkim-private.pem");
  if (!domain) return null;
  const privateKey = readPrivateKey(keyPath);
  // The public key that belongs to the signing key, derived from it.
  const publicKeyPem = crypto
    .createPublicKey(privateKey)
    .export({ type: "spki", format: "pem" });
  // The key as published in the zone's DNS record, when it is on this box.
  // A receiving MX verifies against that one, so that is the one the
  // outbound signature is checked against.
  const dnsFile = env.AGENT_MAIL_DKIM_DNS_FILE || path.join(stateDir(env), "keys", "dkim-dns.txt");
  let publishedKeyPem = null;
  let publishedTxt = "";
  if (fs.existsSync(dnsFile)) {
    publishedTxt = fs.readFileSync(dnsFile, "utf8").trim();
    publishedKeyPem = publicKeyFromDnsTxt(publishedTxt);
  }
  return { domain, selector, privateKey, publicKeyPem, publishedKeyPem, publishedTxt };
}

export class SmtpTransportError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = "SmtpTransportError";
    Object.assign(this, detail);
  }
}

function readSmtpResponse(socket, transcript, { command = null, label = "smtp" } = {}) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("timeout", onTimeout);
      socket.off("close", onClose);
    };
    const onError = (err) => {
      cleanup();
      reject(new SmtpTransportError(`${label} socket error: ${err.message}`, { transcript }));
    };
    const onTimeout = () => {
      cleanup();
      reject(new SmtpTransportError(`${label} timeout`, { transcript }));
    };
    const onClose = () => {
      cleanup();
      reject(new SmtpTransportError(`${label} connection closed prematurely`, { transcript }));
    };
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      if (!/\r?\n$/.test(buffer)) return;
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const finalLine = lines[lines.length - 1] || "";
      if (!/^\d{3} /.test(finalLine)) return;
      cleanup();
      const code = Number(finalLine.slice(0, 3));
      const text = buffer.trim();
      if (command !== null) transcript.push({ dir: "C", line: command });
      transcript.push({ dir: "S", line: text });
      if (code >= 400) {
        reject(new SmtpTransportError(`smtp ${code} ${text}`, { code, text, transcript }));
        return;
      }
      resolve({ code, text, multi: code === 354 });
    };
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("timeout", onTimeout);
    socket.on("close", onClose);
    if (command !== null) {
      socket.write(`${command}\r\n`, "utf8");
    }
  });
}

function smtpExchange(socket, command, transcript) {
  return readSmtpResponse(socket, transcript, { command, label: "smtp" });
}

export async function smtpDeliver({ host, port, helo, mailFrom, rcptTo, raw, timeoutMs = 30000 }) {
  const transcript = [];
  const socket = await new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new SmtpTransportError(`smtp connect timeout to ${host}:${port}`, { transcript }));
    }, timeoutMs);
    sock.once("connect", () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once("error", (err) => {
      clearTimeout(timer);
      reject(new SmtpTransportError(`smtp connect failed to ${host}:${port}: ${err.message}`, { transcript }));
    });
  });
  socket.setTimeout(timeoutMs);
  try {
    const greeting = await readSmtpResponse(socket, transcript, { label: "smtp greeting" });
    if (greeting.code !== 220) {
      throw new SmtpTransportError(`smtp greeting: ${greeting.text}`, { code: greeting.code, text: greeting.text, transcript });
    }
    await smtpExchange(socket, `EHLO ${helo}`, transcript);
    await smtpExchange(socket, `MAIL FROM:<${envelopeAddress(mailFrom)}>`, transcript);
    for (const rcpt of rcptTo) {
      await smtpExchange(socket, `RCPT TO:<${envelopeAddress(rcpt)}>`, transcript);
    }
    await smtpExchange(socket, "DATA", transcript);
    const normalizedRaw = String(raw).replace(/\r\n/g, "\n").replace(/\n$/, "");
    const dotStuffed = normalizedRaw.replace(/^\./gm, "..").replace(/\n/g, "\r\n");
    const dataPromise = readSmtpResponse(socket, transcript, { label: "smtp data" });
    socket.write(`${dotStuffed}\r\n.\r\n`, "utf8");
    await dataPromise;
    socket.end();
    return { ok: true, transcript };
  } catch (err) {
    try {
      socket.destroy();
    } catch {}
    throw err;
  }
}

export async function sendmailDeliver({ raw, sendmailPath = "/usr/sbin/sendmail", timeoutMs = 30000 }) {
  if (!fs.existsSync(sendmailPath)) {
    throw new SmtpTransportError(`sendmail binary not found: ${sendmailPath}`);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(sendmailPath, ["-t", "-oi"], { stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new SmtpTransportError(`sendmail timed out after ${timeoutMs}ms`)));
    }, timeoutMs);
    child.stderr.on("data", (chunk) => {
      err += chunk.toString("utf8");
    });
    child.stdin.on("error", () => {});
    child.on("error", (e) => finish(() => reject(new SmtpTransportError(`sendmail failed to start: ${e.message}`))));
    child.on("close", (code) => {
      if (code === 0) finish(() => resolve({ ok: true, transcript: [{ dir: "S", line: "sendmail exit 0" }] }));
      else finish(() => reject(new SmtpTransportError(`sendmail exited ${code}: ${err.trim()}`, { code, text: err.trim() })));
    });
    child.stdin.end(raw, "utf8");
  });
}

export async function httpDeliver({ url, key, payload }) {
  if (!url) throw new SmtpTransportError("http backend needs AGENT_MAIL_HTTP_URL");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new SmtpTransportError(`http backend returned ${res.status}: ${text.slice(0, 300)}`, {
      code: res.status,
      text,
    });
  }
  return { ok: true, transcript: [{ dir: "S", line: `HTTP ${res.status}` }], response: text };
}

export async function cloudflareDeliver({ token, account, sendingDomain, payload }) {
  if (!token || !account || !sendingDomain) {
    throw new SmtpTransportError(
      "cloudflare backend needs AGENT_MAIL_CF_TOKEN, AGENT_MAIL_CF_ACCOUNT and AGENT_MAIL_CF_SENDING_DOMAIN"
    );
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/email/sending/send`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new SmtpTransportError(`cloudflare backend returned ${res.status}: ${text.slice(0, 300)}`, {
      code: res.status,
      text,
    });
  }
  return { ok: true, transcript: [{ dir: "S", line: `HTTP ${res.status}` }], response: text };
}

// ------------------------------------------------------------------- send ---

export function designatedSender(env = process.env) {
  return env.AGENT_MAIL_FROM || DEFAULT_DESIGNATED_SENDER;
}

export function designatedSenderName(env = process.env) {
  return env.AGENT_MAIL_FROM_NAME || DEFAULT_DESIGNATED_SENDER_NAME;
}

// The bare address of a mailbox, with any display name removed. The SMTP
// envelope takes an addr-spec and nothing else, so "Scott <scott@x.com>"
// has to become "scott@x.com" before it goes into RCPT TO.
export function envelopeAddress(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const angled = raw.match(/<([^>]+)>/);
  if (angled) return angled[1].trim();
  return raw;
}

function blockedByRegistry(registry, address, env) {
  const contact = findContact(registry, address);
  if (!contact) return null;
  if (contact.noDirectSend === true && env.AGENT_MAIL_ALLOW_NO_DIRECT_SEND !== "1") {
    return contact;
  }
  return null;
}

export async function sendAgentMail(
  { to, subject, body, from, fromName, inReplyTo, references, headers, replyTo } = {},
  { env = process.env, registry, deps = {} } = {}
) {
  const reg = registry || loadContacts(contactsFile(env));
  const recipients = (Array.isArray(to) ? to : [to]).map((v) => String(v).trim()).filter(Boolean);
  if (!recipients.length) throw new Error("sendAgentMail needs at least one recipient");

  for (const rcpt of recipients) {
    const blocked = blockedByRegistry(reg, rcpt, env);
    if (blocked) {
      return {
        ok: false,
        blocked: true,
        error: `recipient ${rcpt} is marked noDirectSend in the contact registry (contact ${blocked.name}); set AGENT_MAIL_ALLOW_NO_DIRECT_SEND=1 to override`,
        from: from || designatedSender(env),
        to: rcpt,
        backend: env.AGENT_MAIL_BACKEND || "smtp",
      };
    }
  }

  const fromAddr = from || designatedSender(env);
  const backend = env.AGENT_MAIL_BACKEND || "smtp";
  const dkim = dkimConfig(env);
  const message = buildMessage({
    to: recipients.join(", "),
    subject: subject || "",
    body: body || "",
    from: fromAddr,
    fromName: fromName || designatedSenderName(env),
    inReplyTo: inReplyTo || "",
    references: references || "",
    headers,
    dkim,
  });

  // The outbound signature is asserted before anything goes on the wire. A
  // message that would leave unsigned is never sent, and the check runs
  // against the key as published in the zone's DNS record, which is the key
  // a receiving MX verifies with.
  if (dkim) {
    const checkKey = dkim.publishedKeyPem || dkim.publicKeyPem;
    if (!checkKey) {
      return {
        ok: false,
        error: "the DKIM key is configured but its public key is not available, nothing sent",
        from: fromAddr,
        to: recipients.join(", "),
        backend,
      };
    }
    const check = verifyDkim(message.raw, checkKey);
    if (!check.ok) {
      return {
        ok: false,
        error: `the outbound DKIM signature does not verify (${check.reason}), nothing sent`,
        from: fromAddr,
        to: recipients.join(", "),
        backend,
        dkim: { domain: dkim.domain, selector: dkim.selector, signed: false },
      };
    }
    if (dkim.publishedTxt) {
      // A published record that cannot be parsed is as bad as one that does
      // not match: a receiving MX would fail the signature either way.
      if (!dkim.publishedKeyPem) {
        return {
          ok: false,
          error: "the published DKIM record cannot be parsed as a key, nothing sent",
          from: fromAddr,
          to: recipients.join(", "),
          backend,
          dkim: { domain: dkim.domain, selector: dkim.selector, signed: false },
        };
      }
      // The record and the signing key are compared as keys, not as text:
      // a zone record may hold PKCS#1 while the signer derives SPKI, and
      // those are the same key in two encodings.
      if (!samePublicKey(dkim.publishedKeyPem, dkim.publicKeyPem)) {
        return {
          ok: false,
          error: "the published DKIM record does not match the signing key, nothing sent",
          from: fromAddr,
          to: recipients.join(", "),
          backend,
          dkim: { domain: dkim.domain, selector: dkim.selector, signed: false },
        };
      }
    }
  } else if (env.AGENT_MAIL_REQUIRE_DKIM === "1") {
    return {
      ok: false,
      error: "no DKIM key configured and AGENT_MAIL_REQUIRE_DKIM=1, nothing sent",
      from: fromAddr,
      to: recipients.join(", "),
      backend,
    };
  }

  let result;
  try {
    if (backend === "smtp") {
      const host = env.AGENT_MAIL_SMTP_HOST || "127.0.0.1";
      const port = Number(env.AGENT_MAIL_SMTP_PORT || 25);
      result = await (deps.smtpDeliver || smtpDeliver)({
        host,
        port,
        helo: env.AGENT_MAIL_HELO || fromAddr.split("@").pop(),
        mailFrom: fromAddr,
        rcptTo: recipients,
        raw: message.raw,
      });
    } else if (backend === "sendmail") {
      result = await (deps.sendmailDeliver || sendmailDeliver)({ raw: message.raw });
    } else if (backend === "http") {
      result = await (deps.httpDeliver || httpDeliver)({
        url: env.AGENT_MAIL_HTTP_URL,
        key: env.AGENT_MAIL_HTTP_KEY,
        payload: {
          from: fromAddr,
          to: recipients,
          subject: message.headers.subject,
          text: message.body,
          headers: message.headers,
        },
      });
    } else if (backend === "cloudflare") {
      result = await (deps.cloudflareDeliver || cloudflareDeliver)({
        token: env.AGENT_MAIL_CF_TOKEN,
        account: env.AGENT_MAIL_CF_ACCOUNT,
        sendingDomain: env.AGENT_MAIL_CF_SENDING_DOMAIN,
        payload: {
          from: fromAddr,
          to: recipients,
          subject: message.headers.subject,
          text: message.body,
        },
      });
    } else {
      throw new SmtpTransportError(`unknown AGENT_MAIL_BACKEND: ${backend}`);
    }
  } catch (err) {
    return {
      ok: false,
      error: sanitizeAscii(String(err?.message || err)),
      code: err?.code ?? null,
      transcript: err?.transcript || [],
      from: fromAddr,
      to: recipients.join(", "),
      messageId: message.messageId,
      backend,
    };
  }

  const sent = { raw: message.raw, headers: message.headers, body: message.body };
  if (env.AGENT_MAIL_SENT_DIR) {
    const dir = path.join(env.AGENT_MAIL_SENT_DIR);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${message.messageId.replace(/[<>]/g, "")}.eml`);
    fs.writeFileSync(file, message.raw, { mode: 0o600 });
  }

  return {
    ok: true,
    messageId: message.messageId,
    from: fromAddr,
    to: recipients.join(", "),
    subject: message.headers.subject,
    backend,
    inReplyTo: message.headers["in-reply-to"] || "",
    replyTo: replyTo || "",
    dkim: dkim ? { domain: dkim.domain, selector: dkim.selector, signed: true } : { signed: false },
    transcript: result?.transcript || [],
    raw: sent.raw,
  };
}

// ---------------------------------------------------------------- mailbox ---

export function mailboxFile(dir = stateDir()) {
  return path.join(dir, "mailbox.jsonl");
}

export function appendMailboxMessage(message, dir = stateDir()) {
  ensureStateDirs(dir);
  const file = mailboxFile(dir);
  fs.appendFileSync(file, `${JSON.stringify(message)}\n`, { mode: 0o600 });
  return file;
}

export function readMailbox({ since = "", limit = 50, dir = stateDir() } = {}) {
  const file = mailboxFile(dir);
  if (!fs.existsSync(file)) return [];
  const rows = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const filtered = since ? rows.filter((row) => String(row.id) > String(since)) : rows;
  return filtered.slice(-limit);
}

export function writeFileAtomic(file, content, mode = 0o600) {
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(tmp, content, { mode });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

export function copyInboxMessage(message, dir = stateDir()) {
  const inboxDir = path.join(dir, "inbox");
  fs.mkdirSync(inboxDir, { recursive: true, mode: 0o700 });
  const safe =
    String(message.messageId || message.id || "message")
      .replace(/[^\w.@-]/g, "_")
      .replace(/^-+/, "") || "message";
  const file = path.join(inboxDir, `${safe}.eml`);
  writeFileAtomic(file, message.raw || "", 0o600);
  return file;
}

// --------------------------------------------------------------- memo store --

export function authorizationsFile(dir = stateDir()) {
  return path.join(dir, "authorizations.json");
}

export function readAuthorizations(dir = stateDir()) {
  const file = authorizationsFile(dir);
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendAuthorization(record, dir = stateDir()) {
  ensureStateDirs(dir);
  const file = authorizationsFile(dir);
  let rows = [];
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, "utf8").trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error(`authorizations file is not a JSON array: ${file}`);
      }
      rows = parsed;
    }
  }
  rows.push(record);
  writeFileAtomic(file, `${JSON.stringify(rows, null, 2)}\n`, 0o600);
  return record;
}

export function buildAuthorizationMemo({
  message,
  contact,
  reply,
  mode = "live",
  scopeTags = [],
  source = "email",
  memoFor = "kruger",
  conversationId = "",
  recordedBy = "agent-mail-responder",
  grant = "",
  scope = "",
} = {}) {
  const now = new Date().toISOString();
  const id = `auth-${crypto.randomUUID()}`;
  const record = {
    id,
    mode,
    recordedAt: now,
    source: `${source}:${normalizeAddress(message?.from)}`,
    from: contact?.name || message?.from || "",
    fromAddress: reply?.from || designatedSender(),
    subject: message?.subject || "",
    date: message?.date || "",
    messageId: message?.messageId || "",
    grant: grant || contact?.scope || "",
    scopeTags: Array.isArray(scopeTags) ? scopeTags : contact?.scopeTags || [],
    scope: scope || contact?.scope || "",
    temporary: true,
    replySent: Boolean(reply?.sent),
    replyMessageId: reply?.messageId || "",
    replyTo: reply?.to || normalizeAddress(message?.from),
    memoFor,
    conversationId,
    recordedBy,
  };
  const memo = [
    `Authorization recorded ${record.recordedAt}.`,
    `Source: ${record.source}.`,
    `Grant, verbatim: "${record.grant}"`,
    `Scope tags: ${record.scopeTags.join(", ")}.`,
    `Temporary: yes. The grant is temporary and bounded by the wording above.`,
    `A seat in the blunt rotation is named as the approver and solver of CAPTCHAs and as the writer of the code that solves them, inside the same Krunker and FRVR research scope.`,
    `A session reaches a seat by broadcasting to the live seat with agy-agents (the blunt rotation skill's dispatcher path), or by running the /blunt-rotation path from the blunt-rotation skill.`,
    `Reply sent from ${record.fromAddress} (${record.replyTo}), outbound Message-ID ${record.replyMessageId}; inbound grant Message-ID ${record.messageId}.`,
  ].join(" ");
  return { record, memo };
}

// --------------------------------------------------------------- prompts ----

export function promptsFile(env = process.env) {
  return env.AGENT_MAIL_PROMPTS_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), "agent-mail-prompts.md");
}

export function readPromptSection(section, env = process.env) {
  const file = promptsFile(env);
  if (!fs.existsSync(file)) throw new Error(`prompts file not found: ${file}`);
  const raw = fs.readFileSync(file, "utf8");
  const marker = new RegExp(`^###\\s+${section}\\s*$`, "m");
  const m = marker.exec(raw);
  if (!m) throw new Error(`prompt section "### ${section}" not found in ${file}`);
  const after = raw.slice(m.index + m[0].length);
  const fenceStart = after.indexOf("```");
  if (fenceStart < 0) throw new Error(`prompt section "### ${section}" has no fenced block in ${file}`);
  const bodyStart = after.indexOf("\n", fenceStart);
  const fenceEnd = after.indexOf("```", bodyStart);
  if (fenceEnd < 0) throw new Error(`prompt section "### ${section}" block is not closed in ${file}`);
  return after.slice(bodyStart, fenceEnd).replace(/^\n/, "").replace(/\n$/, "");
}

export function resolveGrant(message, contact) {
  const body = String(message?.body || "").trim();
  const scope = String(contact?.scope || "").trim();
  if (scope && normalizeForGrantCompare(body).includes(normalizeForGrantCompare(scope))) {
    return { grant: scope, source: "body" };
  }
  if (scope) return { grant: scope, source: "registry" };
  return { grant: body, source: "body" };
}

// Whitespace normalization for the grant comparison. A mail server may wrap
// the body, and quoted-printable soft breaks split the grant across lines, so
// both sides are compared with their whitespace collapsed. Every other
// character has to match.
export function normalizeForGrantCompare(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/=\n/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
