"use strict";

/*
 * Hardened binary IPC client for Darkmatter's pure-C11 darkmatter-daemon.
 * Wire protocol: DMIPC1 (matches src/daemon/darkmatter_ipc.h).
 *
 * Security invariants:
 * - Connects strictly over AF_UNIX stream sockets (or an inherited socketpair fd).
 * - Loads the 32-byte IPC key from a 0600 regular file owned by current uid (no symlinks).
 * - Performs mutual HMAC-SHA256 challenge/response bound to process PID (verified by SO_PEERCRED).
 * - Authenticates every post-handshake frame with HMAC-SHA256(session_key, header || payload).
 * - Enforces strictly monotonic tx/rx sequence numbers (fails closed on replay or reorder).
 * - Strips sensitive credential keys before forwarding snapshots or deltas.
 */

const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const DM_IPC_MAGIC = Buffer.from("DMIP", "ascii");
const DM_IPC_VERSION = 1;
const DM_IPC_HEADER_LEN = 24;
const DM_IPC_MAC_LEN = 32;
const DM_IPC_NONCE_LEN = 32;
const DM_IPC_KEY_LEN = 32;
const DM_IPC_MAX_PAYLOAD = 262144;
const DM_IPC_MAX_DELTA_PAYLOAD = 16000;

const DM_IPC_FLAG_AUTHED = 1;

const DM_IPC_MSG = Object.freeze({
  HELLO_CHALLENGE: 0x0001,
  HELLO_AUTH: 0x0002,
  HELLO_OK: 0x0003,
  PING: 0x0004,
  PONG: 0x0005,
  AG_SNAPSHOT: 0x0010,
  AG_DELTA: 0x0011,
  CMD_REQUEST: 0x0020,
  CMD_RESPONSE: 0x0021,
  ERROR: 0x00ff,
});

const DM_IPC_ROLE = Object.freeze({
  AG_BRIDGE: 1,
  ADMIN: 2,
  CLIENT: 3,
});

const SENSITIVE_KEY_RE = /^(token|bearer|authorization|accessToken|refreshToken|apiKey|password|secret|csrf|cookie|chain_seed|chainSeed|enroll_code|enrollCode|phrase|ipcKey|ipc_key)$/i;

function resolveDefaultDarkmatterDir() {
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const base = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(base, "darkmatter");
}

function encodeHeader(msgType, flags, payloadLen, seq) {
  const hdr = Buffer.alloc(DM_IPC_HEADER_LEN);
  DM_IPC_MAGIC.copy(hdr, 0);
  hdr.writeUInt16LE(DM_IPC_VERSION, 4);
  hdr.writeUInt16LE(msgType, 6);
  hdr.writeUInt32LE(flags >>> 0, 8);
  hdr.writeUInt32LE(payloadLen >>> 0, 12);
  hdr.writeBigUInt64LE(BigInt(seq), 16);
  return hdr;
}

function decodeHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < DM_IPC_HEADER_LEN) return null;
  if (!buf.subarray(0, 4).equals(DM_IPC_MAGIC)) {
    throw new Error("DMIPC invalid magic");
  }
  const version = buf.readUInt16LE(4);
  if (version !== DM_IPC_VERSION) {
    throw new Error(`DMIPC unsupported version: ${version}`);
  }
  const msgType = buf.readUInt16LE(6);
  const flags = buf.readUInt32LE(8);
  const payloadLen = buf.readUInt32LE(12);
  const seq = buf.readBigUInt64LE(16);
  if (payloadLen > DM_IPC_MAX_PAYLOAD) {
    throw new Error(`DMIPC payload exceeds limit: ${payloadLen}`);
  }
  return { version, msgType, flags, payloadLen, seq };
}

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function computeClientMac(ipcKey, serverNonce, clientNonce, role, clientPid) {
  const meta = Buffer.alloc(8);
  meta.writeUInt32LE(role >>> 0, 0);
  meta.writeUInt32LE(clientPid >>> 0, 4);
  const msg = Buffer.concat([
    Buffer.from("dm-ipc-v1-client:", "ascii"),
    serverNonce,
    clientNonce,
    meta,
  ]);
  return hmacSha256(ipcKey, msg);
}

function computeServerMac(ipcKey, clientNonce, serverNonce, daemonPid) {
  const meta = Buffer.alloc(4);
  meta.writeUInt32LE(daemonPid >>> 0, 0);
  const msg = Buffer.concat([
    Buffer.from("dm-ipc-v1-server:", "ascii"),
    clientNonce,
    serverNonce,
    meta,
  ]);
  return hmacSha256(ipcKey, msg);
}

function deriveSessionKey(ipcKey, serverNonce, clientNonce) {
  const msg = Buffer.concat([
    Buffer.from("dm-ipc-v1-sess:", "ascii"),
    serverNonce,
    clientNonce,
  ]);
  return hmacSha256(ipcKey, msg);
}

function computeFrameMac(sessionKey, headerBuf, payloadBuf) {
  const h = crypto.createHmac("sha256", sessionKey);
  h.update(headerBuf);
  if (payloadBuf && payloadBuf.length > 0) {
    h.update(payloadBuf);
  }
  return h.digest();
}

function loadIpcKeyFile(keyPath) {
  const st = fs.lstatSync(keyPath);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw new Error("IPC key must be a regular non-symlink file");
  }
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) {
    throw new Error("IPC key file owned by another user");
  }
  if ((st.mode & 0o077) !== 0) {
    throw new Error("IPC key file permissions too open (expected 0600)");
  }
  const raw = fs.readFileSync(keyPath, "utf8").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error("IPC key file must contain 64 hex chars");
  }
  return Buffer.from(raw, "hex");
}

function sanitizeForIpc(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => sanitizeForIpc(item, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) continue;
      out[k] = sanitizeForIpc(v, depth + 1);
    }
    return out;
  }
  return null;
}

class DarkmatterIpcBridge {
  constructor(opts = {}) {
    const defaultDir = resolveDefaultDarkmatterDir();
    this.socketPath = opts.socketPath || path.join(defaultDir, "ipc.sock");
    this.keyPath = opts.keyPath || path.join(defaultDir, "ipc.key");
    this.ipcKey = Buffer.isBuffer(opts.ipcKey) && opts.ipcKey.length === DM_IPC_KEY_LEN
      ? Buffer.from(opts.ipcKey)
      : null;
    this.role = Number.isInteger(opts.role) ? opts.role : DM_IPC_ROLE.AG_BRIDGE;
    this.pid = Number.isInteger(opts.pid) ? opts.pid : process.pid;
    this.reconnectMinMs = Number.isFinite(opts.reconnectMinMs) ? opts.reconnectMinMs : 250;
    this.reconnectMaxMs = Number.isFinite(opts.reconnectMaxMs) ? opts.reconnectMaxMs : 5000;
    this.onCommandHandler = typeof opts.onCommand === "function" ? opts.onCommand : null;
    this.onConnectHandler = typeof opts.onConnect === "function" ? opts.onConnect : null;
    this.onDisconnectHandler = typeof opts.onDisconnect === "function" ? opts.onDisconnect : null;

    this.socket = null;
    this.rxBuf = Buffer.alloc(0);
    this.phase = "idle"; // idle | connecting | wait_challenge | wait_ok | authed
    this.serverNonce = null;
    this.clientNonce = null;
    this.daemonPid = 0;
    this.chainId = "";
    this.sessionKey = null;
    this.nextRxSeq = 1n;
    this.nextTxSeq = 1n;
    this.started = false;
    this.stopped = false;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.activeKey = null;
    this.lastError = null;
  }

  onCommand(handler) {
    this.onCommandHandler = typeof handler === "function" ? handler : null;
  }

  isConnected() {
    return this.phase === "authed" && Boolean(this.socket && !this.socket.destroyed);
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.reconnectAttempt = 0;
    this._connectOnce();
  }

  stop() {
    this.stopped = true;
    this.started = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._teardownSocket();
  }

  _teardownSocket() {
    const wasAuthed = this.phase === "authed";
    this.phase = "idle";
    this.rxBuf = Buffer.alloc(0);
    if (this.sessionKey) {
      this.sessionKey.fill(0);
      this.sessionKey = null;
    }
    if (this.serverNonce) {
      this.serverNonce.fill(0);
      this.serverNonce = null;
    }
    if (this.clientNonce) {
      this.clientNonce.fill(0);
      this.clientNonce = null;
    }
    if (this.activeKey) {
      this.activeKey.fill(0);
      this.activeKey = null;
    }
    if (this.socket) {
      const sock = this.socket;
      this.socket = null;
      sock.removeAllListeners();
      try {
        sock.destroy();
      } catch {}
    }
    if (wasAuthed && this.onDisconnectHandler) {
      try {
        this.onDisconnectHandler();
      } catch {}
    }
  }

  _scheduleReconnect() {
    if (this.stopped || !this.started || this.reconnectTimer) return;
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectMinMs * Math.pow(2, Math.min(this.reconnectAttempt, 6))
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connectOnce();
    }, delay);
    if (typeof this.reconnectTimer.unref === "function") {
      this.reconnectTimer.unref();
    }
  }

  _connectOnce() {
    if (this.stopped || !this.started || this.socket) return;
    let key;
    try {
      key = this.ipcKey ? Buffer.from(this.ipcKey) : loadIpcKeyFile(this.keyPath);
    } catch (err) {
      this.lastError = err;
      this._scheduleReconnect();
      return;
    }
    if (!fs.existsSync(this.socketPath)) {
      key.fill(0);
      this._scheduleReconnect();
      return;
    }

    this.activeKey = key;
    this.phase = "connecting";
    this.rxBuf = Buffer.alloc(0);
    this.nextRxSeq = 1n;
    this.nextTxSeq = 1n;

    const sock = net.createConnection({ path: this.socketPath });
    this.socket = sock;

    sock.on("connect", () => {
      this.phase = "wait_challenge";
    });
    sock.on("data", (chunk) => {
      try {
        this._onData(chunk);
      } catch (err) {
        this.lastError = err;
        this._teardownSocket();
        this._scheduleReconnect();
      }
    });
    sock.on("error", (err) => {
      this.lastError = err;
      this._teardownSocket();
      this._scheduleReconnect();
    });
    sock.on("close", () => {
      this._teardownSocket();
      this._scheduleReconnect();
    });
  }

  _onData(chunk) {
    this.rxBuf = this.rxBuf.length > 0 ? Buffer.concat([this.rxBuf, chunk]) : chunk;

    for (;;) {
      if (this.rxBuf.length < DM_IPC_HEADER_LEN) return;
      const hdrBuf = this.rxBuf.subarray(0, DM_IPC_HEADER_LEN);
      const hdr = decodeHeader(hdrBuf);
      const macLen = this.phase === "authed" ? DM_IPC_MAC_LEN : 0;
      const frameLen = DM_IPC_HEADER_LEN + hdr.payloadLen + macLen;
      if (this.rxBuf.length < frameLen) return;

      const payload = this.rxBuf.subarray(DM_IPC_HEADER_LEN, DM_IPC_HEADER_LEN + hdr.payloadLen);

      if (this.phase === "wait_challenge") {
        if (hdr.msgType !== DM_IPC_MSG.HELLO_CHALLENGE || hdr.seq !== 0n || hdr.payloadLen !== DM_IPC_NONCE_LEN + 4) {
          throw new Error("DMIPC invalid HELLO_CHALLENGE");
        }
        this.serverNonce = Buffer.from(payload.subarray(0, DM_IPC_NONCE_LEN));
        this.daemonPid = payload.readUInt32LE(DM_IPC_NONCE_LEN);
        this.clientNonce = crypto.randomBytes(DM_IPC_NONCE_LEN);

        const clientMac = computeClientMac(
          this.activeKey,
          this.serverNonce,
          this.clientNonce,
          this.role,
          this.pid
        );
        const meta = Buffer.alloc(8);
        meta.writeUInt32LE(this.role >>> 0, 0);
        meta.writeUInt32LE(this.pid >>> 0, 4);
        const authPayload = Buffer.concat([this.clientNonce, meta, clientMac]);
        const authHdr = encodeHeader(DM_IPC_MSG.HELLO_AUTH, 0, authPayload.length, 0n);
        this.phase = "wait_ok";
        this.socket.write(Buffer.concat([authHdr, authPayload]));
      } else if (this.phase === "wait_ok") {
        if (
          hdr.msgType !== DM_IPC_MSG.HELLO_OK ||
          hdr.seq !== 0n ||
          (hdr.flags & DM_IPC_FLAG_AUTHED) === 0 ||
          hdr.payloadLen < DM_IPC_MAC_LEN + 2
        ) {
          throw new Error("DMIPC invalid HELLO_OK");
        }
        const gotServerMac = payload.subarray(0, DM_IPC_MAC_LEN);
        const expectedServerMac = computeServerMac(
          this.activeKey,
          this.clientNonce,
          this.serverNonce,
          this.daemonPid
        );
        if (!crypto.timingSafeEqual(gotServerMac, expectedServerMac)) {
          throw new Error("DMIPC server MAC verification failed");
        }
        const chainLen = payload.readUInt16LE(DM_IPC_MAC_LEN);
        if (DM_IPC_MAC_LEN + 2 + chainLen !== hdr.payloadLen) {
          throw new Error("DMIPC invalid HELLO_OK chain length");
        }
        this.chainId = payload.subarray(DM_IPC_MAC_LEN + 2, DM_IPC_MAC_LEN + 2 + chainLen).toString("utf8");
        this.sessionKey = deriveSessionKey(this.activeKey, this.serverNonce, this.clientNonce);
        this.activeKey.fill(0);
        this.activeKey = null;
        this.serverNonce.fill(0);
        this.serverNonce = null;
        this.clientNonce.fill(0);
        this.clientNonce = null;
        this.nextRxSeq = 1n;
        this.nextTxSeq = 1n;
        this.phase = "authed";
        this.reconnectAttempt = 0;
        if (this.onConnectHandler) {
          try {
            this.onConnectHandler({ chainId: this.chainId, daemonPid: this.daemonPid });
          } catch {}
        }
      } else if (this.phase === "authed") {
        const gotMac = this.rxBuf.subarray(DM_IPC_HEADER_LEN + hdr.payloadLen, frameLen);
        if ((hdr.flags & DM_IPC_FLAG_AUTHED) === 0 || hdr.seq !== this.nextRxSeq) {
          throw new Error("DMIPC sequence mismatch or unauthenticated frame");
        }
        const expectedMac = computeFrameMac(this.sessionKey, hdrBuf, payload);
        if (!crypto.timingSafeEqual(gotMac, expectedMac)) {
          throw new Error("DMIPC frame MAC mismatch");
        }
        this.nextRxSeq += 1n;
        this._handleAuthedFrame(hdr.msgType, Buffer.from(payload));
      } else {
        throw new Error(`DMIPC unexpected data in phase ${this.phase}`);
      }

      this.rxBuf = this.rxBuf.subarray(frameLen);
    }
  }

  _sendFrame(msgType, payloadBuf) {
    if (!this.isConnected() || !this.sessionKey) return false;
    const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || "");
    if (payload.length > DM_IPC_MAX_PAYLOAD) return false;
    const hdr = encodeHeader(msgType, DM_IPC_FLAG_AUTHED, payload.length, this.nextTxSeq);
    const mac = computeFrameMac(this.sessionKey, hdr, payload);
    this.nextTxSeq += 1n;
    try {
      this.socket.write(Buffer.concat([hdr, payload, mac]));
      return true;
    } catch (err) {
      this.lastError = err;
      this._teardownSocket();
      this._scheduleReconnect();
      return false;
    }
  }

  _handleAuthedFrame(msgType, payload) {
    if (msgType === DM_IPC_MSG.PING) {
      this._sendFrame(DM_IPC_MSG.PONG, payload);
      return;
    }
    if (msgType === DM_IPC_MSG.CMD_REQUEST && payload.length >= 8) {
      const reqId = payload.readBigUInt64LE(0);
      const rawJson = payload.subarray(8).toString("utf8");
      let cmd = null;
      try {
        cmd = JSON.parse(rawJson);
      } catch {
        this._sendCommandResponse(reqId, 400, { ok: false, error: "invalid_json" });
        return;
      }
      if (!this.onCommandHandler) {
        this._sendCommandResponse(reqId, 501, { ok: false, error: "no_command_handler" });
        return;
      }
      Promise.resolve()
        .then(() => this.onCommandHandler(cmd))
        .then((result) => {
          const status = Number.isInteger(result?.status) ? result.status : 200;
          const body = result && result.body !== undefined ? result.body : result;
          this._sendCommandResponse(reqId, status, sanitizeForIpc(body));
        })
        .catch((err) => {
          const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
          this._sendCommandResponse(reqId, status, {
            ok: false,
            error: err?.message || "command_failed",
          });
        });
    }
  }

  _sendCommandResponse(reqId, status, bodyObj) {
    const hdr = Buffer.alloc(12);
    hdr.writeBigUInt64LE(BigInt(reqId), 0);
    hdr.writeUInt32LE(status >>> 0, 8);
    const jsonBuf = Buffer.from(JSON.stringify(bodyObj ?? { ok: true }), "utf8");
    const maxBody = DM_IPC_MAX_PAYLOAD - 12;
    const clipped = jsonBuf.length <= maxBody ? jsonBuf : Buffer.from('{"ok":false,"error":"response_too_large"}', "utf8");
    return this._sendFrame(DM_IPC_MSG.CMD_RESPONSE, Buffer.concat([hdr, clipped]));
  }

  pushSnapshot(snapshotObj) {
    if (!this.isConnected()) return false;
    const clean = sanitizeForIpc(snapshotObj || {});
    const buf = Buffer.from(JSON.stringify(clean), "utf8");
    if (buf.length > DM_IPC_MAX_PAYLOAD) return false;
    return this._sendFrame(DM_IPC_MSG.AG_SNAPSHOT, buf);
  }

  pushDelta(eventName, data) {
    if (!this.isConnected()) return false;
    const env = {
      event: String(eventName || "update"),
      ts: Date.now(),
      data: sanitizeForIpc(data),
    };
    const buf = Buffer.from(JSON.stringify(env), "utf8");
    if (buf.length > DM_IPC_MAX_DELTA_PAYLOAD) return false;
    return this._sendFrame(DM_IPC_MSG.AG_DELTA, buf);
  }

  ping(label = "ping") {
    return this._sendFrame(DM_IPC_MSG.PING, Buffer.from(String(label), "utf8"));
  }
}

module.exports = {
  DM_IPC_VERSION,
  DM_IPC_HEADER_LEN,
  DM_IPC_MAC_LEN,
  DM_IPC_MAX_PAYLOAD,
  DM_IPC_FLAG_AUTHED,
  DM_IPC_MSG,
  DM_IPC_ROLE,
  resolveDefaultDarkmatterDir,
  loadIpcKeyFile,
  sanitizeForIpc,
  encodeHeader,
  decodeHeader,
  computeClientMac,
  computeServerMac,
  deriveSessionKey,
  computeFrameMac,
  DarkmatterIpcBridge,
};
