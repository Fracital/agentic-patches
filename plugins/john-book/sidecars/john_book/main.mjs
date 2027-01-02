/**
 * Native Hotbox / John Book sidecar backend.
 *
 * Reads and updates <appDataDir>/brain/<convId>/john-book.json, attaches live
 * swarm roster/head metadata from .system_generated/swarm/, computes
 * mtime-cached Smoke Sesh Telemetry from transcripts, and serves HD PNG assets.
 */
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const SELF_FILE_PATH = fileURLToPath(import.meta.url);
const __dirname = dirname(SELF_FILE_PATH);
const ASSETS_DIR = join(__dirname, '..', '..', 'assets');
const LOGO_PATH = join(ASSETS_DIR, 'logo.svg');
const JOINT_PNG_PATH = join(ASSETS_DIR, 'joint.png');
const AVATARS_DIR = join(ASSETS_DIR, 'avatars');

const CONV_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const SEAT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const AVATAR_NAME_RE = /^[a-z0-9_-]{1,32}$/;
const VALID_KINDS = new Set(['john', 'john-of-all-johns', 'idea', 'note', 'dispatch']);
const VALID_BAR_STATUS = new Set(['shame', 'grinding', 'proud']);
const ACTIVE_BUILDER_STATUSES = new Set(['working', 'running', 'active', 'in_progress', 'dispatched']);
const PNG_HEADERS = { 'Cache-Control': 'no-store' };
const SELF_WATCH_INTERVAL_MS = 2000;
const MAX_TRANSCRIPT_CACHE = 2048;
const TRANSCRIPT_CHUNK_BYTES = 512 * 1024;
const MAX_TRANSCRIPT_STEPS = 300;
const RECENT_BOOK_CACHE_TTL_MS = 15_000;
const MAX_PASS_TIMESTAMPS = 200;
const MAX_SWARM_BOARD_MESSAGES = 80;
const MAX_SWARM_BOARD_TEXT_CHARS = 32768;
const SWARM_META_CACHE = new Map();
const MAX_SWARM_META_CACHE = 64;
const FIVE_MIN_MS = 5 * 60 * 1000;
const TEN_MIN_MS = 10 * 60 * 1000;
const ACTIVE_WINDOW_MS = 90 * 1000;
const WATCH_DEBOUNCE_MS = 150;
const DEFAULT_WAIT_TIMEOUT_MS = 20_000;
const MIN_WAIT_TIMEOUT_MS = 500;
const MAX_WAIT_TIMEOUT_MS = 30_000;

const DEFAULT_SEATS = [
  { name: 'diogenes', role: 'Homeless Street Cynic', icon: 'D' },
  { name: 'schizo', role: 'Pattern-Seer / Conspiracy Architect', icon: 'Z' },
  { name: 'socrates', role: 'Philosopher / Gadfly', icon: 'S' },
  { name: 'nietzsche', role: 'Iconoclast / Will-to-Power Thinker', icon: 'N' },
  { name: 'epictetus', role: 'Stoic Pragmatist', icon: 'E' },
  { name: 'dre', role: 'Note-Taker & Swarm Dispatcher', icon: 'R' },
];

const STATIC = {
  '/styles.css': [join(__dirname, 'styles.css'), 'text/css; charset=utf-8'],
  '/app.js': [join(__dirname, 'app.js'), 'application/javascript; charset=utf-8'],
  '/smoke-worker.js': [join(__dirname, 'smoke-worker.js'), 'application/javascript; charset=utf-8'],
  '/logo.svg': [LOGO_PATH, 'image/svg+xml; charset=utf-8'],
};

const transcriptCache = new Map();
const transcriptSinceCache = new Map();
const recentBookConvCache = new Map();

function safeReaddir(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function sidecarAppDataDir() {
  const raw = process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR;
  if (!raw) return null;
  if (raw.trim() !== raw || /[\0,;]/.test(raw) || !isAbsolute(raw)) return '';
  const rest = /^[A-Za-z]:[\\/]/.test(raw) ? raw.slice(2) : raw;
  return rest.includes(':') ? '' : resolvePath(raw);
}

function findAppDataDir() {
  const override = sidecarAppDataDir();
  if (override !== null) {
    return override && existsSync(join(override, 'brain')) ? override : '';
  }
  const dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (dataDir) {
    for (let d = dataDir; d !== dirname(d); d = dirname(d)) {
      if (basename(d) !== 'sidecar_data') continue;
      const appData = dirname(d);
      if (existsSync(join(appData, 'brain'))) return appData;
    }
  }
  const preferred = join(homedir(), '.gemini', 'antigravity');
  if (existsSync(join(preferred, 'brain'))) return preferred;
  const root = join(homedir(), '.gemini');
  for (const name of safeReaddir(root).sort()) {
    const candidate = join(root, name);
    if (existsSync(join(candidate, 'brain'))) return candidate;
  }
  return preferred;
}

function brainDirPath(appData, convId, ...rel) {
  if (!appData || !CONV_ID_RE.test(convId)) return null;
  const root = resolvePath(appData, 'brain');
  const sub = resolvePath(root, convId);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (!sub.startsWith(prefix)) return null;
  return join(sub, ...rel);
}

function isWithinDir(rootDir, targetPath) {
  try {
    const root = realpathSync(rootDir);
    const prefix = root.endsWith(sep) ? root : root + sep;
    const real = realpathSync(targetPath);
    return real.startsWith(prefix);
  } catch {
    return false;
  }
}

function isWithinBrain(appData, targetPath) {
  return isWithinDir(join(appData, 'brain'), targetPath);
}

function readPngAsset(rootDir, filePath) {
  if (!existsSync(filePath) || !isWithinDir(rootDir, filePath)) return null;
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return null;
    return readFileSync(filePath);
  } catch {
    return null;
  }
}

function findMostRecentBookConvId(appData) {
  const now = Date.now();
  const cached = recentBookConvCache.get(appData);
  if (cached && now - cached.tsMs < RECENT_BOOK_CACHE_TTL_MS) {
    return cached.convId;
  }
  const brainRoot = join(appData, 'brain');
  let bestId = '';
  let bestMtime = -1;
  for (const entry of safeReaddir(brainRoot)) {
    if (!CONV_ID_RE.test(entry)) continue;
    const bookPath = join(brainRoot, entry, 'john-book.json');
    try {
      const st = statSync(bookPath);
      if (st.isFile() && st.mtimeMs > bestMtime && isWithinBrain(appData, bookPath)) {
        bestMtime = st.mtimeMs;
        bestId = entry;
      }
    } catch {
      // ignore missing or unreadable files
    }
  }
  recentBookConvCache.set(appData, { convId: bestId, tsMs: now });
  return bestId;
}

function defaultSeatsClone() {
  return DEFAULT_SEATS.map((s) => ({ ...s }));
}

function defaultBook(convId) {
  return {
    title: 'Blunt Rotation',
    topic: convId ? `Session ${convId.slice(0, 8)}` : 'No active rotation yet',
    inTheBlunt: '',
    targetBar: {
      label: 'Target Bar',
      current: 'Baseline not set',
      target: 'Set measurable target',
      status: 'grinding',
    },
    round: 1,
    activeHolder: DEFAULT_SEATS[0].name,
    createdAt: '',
    updatedAt: '',
    holdingContext: false,
    puffCount: 0,
    puffTokens: 0,
    ashAt: '',
    ashOffset: 0,
    passTimestamps: [],
    seats: defaultSeatsClone(),
    entries: [],
    dispatchedBuilders: [],
  };
}

function normalizeBook(raw, convId) {
  const base = defaultBook(convId);
  if (!raw || typeof raw !== 'object') return base;

  const rawSeatTokens = raw.seatTokens && typeof raw.seatTokens === 'object' ? raw.seatTokens : {};
  const rawSeats = Array.isArray(raw.seats) ? raw.seats : [];
  const seats = [];
  const seenSeats = new Set();
  for (const s of rawSeats) {
    if (!s || typeof s !== 'object') continue;
    const name = String(s.name || '').trim().toLowerCase();
    if (!name || seenSeats.has(name)) continue;
    seenSeats.add(name);
    const rawTok = s.tokens ?? s.tokensCrunched ?? s.tokenCount ?? rawSeatTokens[name];
    const parsedTok = Number(rawTok);
    const seatObj = {
      name,
      role: typeof s.role === 'string' && s.role.trim() ? s.role.trim() : 'Custom Seat',
      icon:
        typeof s.icon === 'string' && s.icon.trim()
          ? s.icon.trim().slice(0, 2).toUpperCase()
          : name.slice(0, 1).toUpperCase(),
    };
    // Preserve per-seat token counts only when the book supplies a valid non-negative number.
    if (rawTok !== undefined && rawTok !== null && rawTok !== '' && Number.isFinite(parsedTok) && parsedTok >= 0) {
      seatObj.tokens = Math.floor(parsedTok);
    }
    seats.push(seatObj);
  }
  if (!seats.length) {
    for (const s of defaultSeatsClone()) seats.push(s);
  }

  const rawBar = raw.targetBar && typeof raw.targetBar === 'object' ? raw.targetBar : {};
  const barStatus = VALID_BAR_STATUS.has(rawBar.status) ? rawBar.status : 'grinding';

  const entries = Array.isArray(raw.entries)
    ? raw.entries
        .filter((e) => e && typeof e === 'object')
        .map((e, idx) => ({
          id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `e-${String(idx + 1).padStart(3, '0')}`,
          round: Number.isFinite(Number(e.round)) && Number(e.round) >= 1 ? Math.floor(Number(e.round)) : 1,
          seat: typeof e.seat === 'string' && e.seat.trim() ? e.seat.trim() : 'dre',
          kind: VALID_KINDS.has(e.kind) ? e.kind : 'note',
          title: typeof e.title === 'string' ? e.title : '',
          // External writers sometimes store entry body under summary instead of text.
          text:
            typeof e.text === 'string' && e.text
              ? e.text
              : typeof e.summary === 'string'
                ? e.summary
                : '',
          timestamp: typeof e.timestamp === 'string' && e.timestamp ? e.timestamp : '',
        }))
    : [];

  const dispatchedBuilders = Array.isArray(raw.dispatchedBuilders)
    ? raw.dispatchedBuilders
        .filter((b) => b && typeof b === 'object')
        .map((b) => ({
          name: typeof b.name === 'string' ? b.name : 'builder',
          johnTitle: typeof b.johnTitle === 'string' ? b.johnTitle : '',
          status: typeof b.status === 'string' ? b.status : 'working',
          model: typeof b.model === 'string' ? b.model : 'default',
          timestamp: typeof b.timestamp === 'string' ? b.timestamp : '',
        }))
    : [];

  const passTimestamps = Array.isArray(raw.passTimestamps)
    ? raw.passTimestamps
        .filter((t) => typeof t === 'string' && t.trim().length > 0)
        .slice(-MAX_PASS_TIMESTAMPS)
    : [];

  const activeHolder =
    typeof raw.activeHolder === 'string' && raw.activeHolder.trim()
      ? raw.activeHolder.trim()
      : seats[0].name;

  return {
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : base.title,
    topic: typeof raw.topic === 'string' ? raw.topic : base.topic,
    inTheBlunt: typeof raw.inTheBlunt === 'string' ? raw.inTheBlunt.trim().slice(0, 240) : '',
    targetBar: {
      label: typeof rawBar.label === 'string' && rawBar.label.trim() ? rawBar.label.trim() : base.targetBar.label,
      current: typeof rawBar.current === 'string' ? rawBar.current : base.targetBar.current,
      target: typeof rawBar.target === 'string' ? rawBar.target : base.targetBar.target,
      status: barStatus,
    },
    round: Number.isFinite(Number(raw.round)) && Number(raw.round) >= 1 ? Math.floor(Number(raw.round)) : 1,
    activeHolder,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : base.updatedAt,
    holdingContext: Boolean(raw.holdingContext),
    puffCount: Number.isFinite(Number(raw.puffCount)) && Number(raw.puffCount) >= 0 ? Math.floor(Number(raw.puffCount)) : 0,
    puffTokens: Number.isFinite(Number(raw.puffTokens)) && Number(raw.puffTokens) >= 0 ? Math.floor(Number(raw.puffTokens)) : 0,
    ashAt: typeof raw.ashAt === 'string' && raw.ashAt ? raw.ashAt : '',
    ashOffset: Number.isFinite(Number(raw.ashOffset)) && Number(raw.ashOffset) >= 0 ? Math.floor(Number(raw.ashOffset)) : 0,
    passTimestamps,
    seats,
    entries,
    dispatchedBuilders,
  };
}

function readBook(appData, convId) {
  if (!convId || !CONV_ID_RE.test(convId)) {
    return { exists: false, data: defaultBook(''), fileMtimeMs: 0, fileBirthtimeMs: 0 };
  }
  const bookPath = brainDirPath(appData, convId, 'john-book.json');
  if (!bookPath || !existsSync(bookPath) || !isWithinBrain(appData, bookPath)) {
    return { exists: false, data: defaultBook(convId), fileMtimeMs: 0, fileBirthtimeMs: 0 };
  }
  try {
    const st = statSync(bookPath);
    const raw = JSON.parse(readFileSync(bookPath, 'utf-8'));
    const explicitEmptySeats = Boolean(raw && typeof raw === 'object' && Array.isArray(raw.seats) && raw.seats.length === 0);
    return {
      exists: true,
      data: normalizeBook(raw, convId),
      explicitEmptySeats,
      fileMtimeMs: st.mtimeMs || 0,
      fileBirthtimeMs: st.birthtimeMs || st.ctimeMs || st.mtimeMs || 0,
    };
  } catch {
    return { exists: false, data: defaultBook(convId), explicitEmptySeats: false, fileMtimeMs: 0, fileBirthtimeMs: 0 };
  }
}

function buildAllowedHotboxSeats(book) {
  const allowed = new Set();
  const seats = book && Array.isArray(book.seats) ? book.seats : [];
  for (const s of seats) {
    const name = String(s && typeof s === 'object' ? s.name : s || '')
      .trim()
      .toLowerCase();
    if (name) allowed.add(name);
  }
  return allowed;
}

function buildAllowedHotboxMembers(book, explicitEmptySeats = false) {
  if (explicitEmptySeats) return new Set();
  const allowed = buildAllowedHotboxSeats(book);
  const builders = book && Array.isArray(book.dispatchedBuilders) ? book.dispatchedBuilders : [];
  for (const b of builders) {
    const name = String(b && typeof b === 'object' ? b.name : b || '')
      .trim()
      .toLowerCase();
    if (name) allowed.add(name);
  }
  return allowed;
}

function filterHotboxSwarmMembers(swarmMembers, book, explicitEmptySeats = false) {
  if (!swarmMembers || typeof swarmMembers !== 'object' || explicitEmptySeats) return {};
  const allowed = buildAllowedHotboxMembers(book, explicitEmptySeats);
  if (!allowed.size) return {};
  const filtered = {};
  for (const [name, member] of Object.entries(swarmMembers)) {
    const lowerName = String(name || '').trim().toLowerCase();
    if (!lowerName || !allowed.has(lowerName)) continue;
    filtered[name] = member;
  }
  return filtered;
}

function isHotboxBoardEntryAllowed(entry, allowed, sinceMs = 0) {
  if (!entry || !allowed.size) return false;
  const author = String(entry.agent || entry.sender || entry.author || '')
    .trim()
    .toLowerCase();
  if (!author || !allowed.has(author)) return false;
  // Exclude coordinator briefs addressed to a non-hotbox worker even if coordinator is seated.
  if (author === 'coordinator') {
    const firstMention =
      typeof entry.firstMention === 'string'
        ? entry.firstMention
        : (() => {
            const text = String(entry.text || '').trim();
            const mention = /^@([a-z0-9][a-z0-9_-]*)/i.exec(text);
            return mention ? mention[1].toLowerCase() : '';
          })();
    if (firstMention && !allowed.has(firstMention)) return false;
  }
  if (sinceMs > 0) {
    const msgMs = parseIsoMs(entry.time);
    if (msgMs > 0 && msgMs < sinceMs) return false;
  }
  return true;
}

function filterHotboxSwarmBoard(swarmBoard, book, sinceMs = 0) {
  if (!Array.isArray(swarmBoard) || !swarmBoard.length) return [];
  const allowed = buildAllowedHotboxSeats(book);
  if (!allowed.size) return [];
  return swarmBoard.filter((m) => isHotboxBoardEntryAllowed(m, allowed, sinceMs));
}

function summarizeHotboxBoardIndex(boardIndex, book, sinceMs = 0) {
  if (!Array.isArray(boardIndex) || !boardIndex.length) {
    return { count: 0, latestMs: 0 };
  }
  const allowed = buildAllowedHotboxSeats(book);
  if (!allowed.size) return { count: 0, latestMs: 0 };
  let count = 0;
  let latestMs = 0;
  for (let i = 0; i < boardIndex.length; i += 1) {
    const item = boardIndex[i];
    if (!isHotboxBoardEntryAllowed(item, allowed, sinceMs)) continue;
    count += 1;
    const ms = parseIsoMs(item.time);
    if (ms > latestMs) latestMs = ms;
  }
  return { count, latestMs };
}

function resolveSessionStartMs(book, fileBirthtimeMs = 0, fileMtimeMs = 0) {
  const createdMs = parseIsoMs(book?.createdAt);
  if (createdMs > 0) return createdMs;
  let earliestMs = 0;
  const consider = (ms) => {
    if (Number.isFinite(ms) && ms > 0 && (!earliestMs || ms < earliestMs)) {
      earliestMs = ms;
    }
  };
  for (const e of book?.entries || []) consider(parseIsoMs(e?.timestamp));
  for (const t of book?.passTimestamps || []) consider(parseIsoMs(t));
  consider(fileBirthtimeMs);
  consider(parseIsoMs(book?.updatedAt));
  consider(fileMtimeMs);
  return earliestMs;
}

function readSwarmMeta(appData, convId) {
  if (!convId || !CONV_ID_RE.test(convId)) {
    return {
      swarmMembers: {},
      allSwarmMembers: {},
      swarmHead: 0,
      swarmBoard: [],
      boardIndex: [],
      seqTimes: {},
      boardMtimeMs: 0,
      boardLatestMs: 0,
    };
  }
  let swarmMembers = {};
  let swarmHead = 0;
  let swarmBoard = [];
  let boardIndex = [];
  const seqTimes = Object.create(null);
  let boardMtimeMs = 0;
  let boardLatestMs = 0;

  const membersPath = brainDirPath(appData, convId, '.system_generated', 'swarm', 'members.json');
  const boardPath = brainDirPath(appData, convId, '.system_generated', 'swarm', 'board.jsonl');
  let membersSig = '';
  let boardSig = '';
  try {
    if (membersPath && isWithinBrain(appData, membersPath)) {
      const mst = statSync(membersPath);
      if (mst.isFile()) membersSig = `${mst.mtimeMs}:${mst.size}`;
    }
  } catch {}
  try {
    if (boardPath && isWithinBrain(appData, boardPath)) {
      const bst = statSync(boardPath);
      if (bst.isFile()) {
        boardMtimeMs = bst.mtimeMs || 0;
        boardSig = `${bst.mtimeMs}:${bst.size}`;
      }
    }
  } catch {}

  const metaCacheKey = `${appData}\0${convId}`;
  const cachedMeta = SWARM_META_CACHE.get(metaCacheKey);
  if (cachedMeta && cachedMeta.membersSig === membersSig && cachedMeta.boardSig === boardSig) {
    return cachedMeta.value;
  }

  if (membersSig && membersPath) {
    try {
      const parsed = JSON.parse(readFileSync(membersPath, 'utf-8'));
      if (parsed && typeof parsed.members === 'object' && parsed.members !== null) {
        swarmMembers = parsed.members;
      }
    } catch {
      swarmMembers = {};
    }
  }

  if (boardSig && boardPath) {
    try {
      const text = readFileSync(boardPath, 'utf-8');
      const lines = text.split('\n').filter((line) => line.trim().length > 0);
      swarmHead = lines.length;
      const startIdx = Math.max(0, lines.length - MAX_SWARM_BOARD_MESSAGES);
      for (let i = 0; i < lines.length; i += 1) {
        try {
          const obj = JSON.parse(lines[i]);
          if (!obj || typeof obj !== 'object') continue;
          const time =
            typeof obj.time === 'string' && obj.time
              ? obj.time
              : typeof obj.timestamp === 'string' && obj.timestamp
                ? obj.timestamp
                : typeof obj.created_at === 'string' && obj.created_at
                  ? obj.created_at
                  : '';
          const seq =
            Number.isFinite(Number(obj.seq)) && Number(obj.seq) > 0
              ? Math.floor(Number(obj.seq))
              : i + 1;
          if (time && seq > 0) seqTimes[seq] = time;
          const rawMsgText =
            typeof obj.text === 'string'
              ? obj.text
              : typeof obj.message === 'string'
                ? obj.message
                : typeof obj.content === 'string'
                  ? obj.content
                  : '';
          if (!rawMsgText.trim()) continue;
          const agent =
            typeof obj.agent === 'string' && obj.agent.trim()
              ? obj.agent.trim()
              : typeof obj.sender === 'string' && obj.sender.trim()
                ? obj.sender.trim()
                : typeof obj.author === 'string' && obj.author.trim()
                  ? obj.author.trim()
                  : 'unknown';
          const mentionMatch = /^@([a-z0-9][a-z0-9_-]*)/i.exec(rawMsgText.trim());
          boardIndex.push({
            seq,
            agent,
            time,
            firstMention: mentionMatch ? mentionMatch[1].toLowerCase() : '',
          });
          if (i < startIdx) continue;
          const msgText =
            rawMsgText.length > MAX_SWARM_BOARD_TEXT_CHARS
              ? `${rawMsgText.slice(0, MAX_SWARM_BOARD_TEXT_CHARS - 3)}...`
              : rawMsgText;
          const kind = typeof obj.kind === 'string' && obj.kind.trim() ? obj.kind.trim() : 'message';
          swarmBoard.push({ seq, agent, kind, time, text: msgText });
        } catch {
          // ignore malformed JSONL line
        }
      }
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const lastObj = JSON.parse(lines[i]);
          const tsRaw = lastObj?.timestamp || lastObj?.created_at || lastObj?.time || '';
          const parsed = parseIsoMs(tsRaw);
          if (parsed > 0) {
            boardLatestMs = parsed;
            break;
          }
        } catch {
          // walk backward past malformed trailing JSONL lines
        }
      }
    } catch {
      swarmHead = 0;
      swarmBoard = [];
      boardIndex = [];
      boardMtimeMs = 0;
      boardLatestMs = 0;
    }
  }

  const visibleMembers = {};
  for (const [mName, mVal] of Object.entries(swarmMembers)) {
    if (mVal && mVal.killed === true) continue;
    visibleMembers[mName] = mVal;
  }
  const result = {
    swarmMembers: visibleMembers,
    allSwarmMembers: swarmMembers,
    swarmHead,
    swarmBoard,
    boardIndex,
    seqTimes,
    boardMtimeMs,
    boardLatestMs,
  };
  if (SWARM_META_CACHE.size >= MAX_SWARM_META_CACHE) {
    const oldest = SWARM_META_CACHE.keys().next().value;
    if (oldest !== undefined) SWARM_META_CACHE.delete(oldest);
  }
  SWARM_META_CACHE.set(metaCacheKey, { membersSig, boardSig, value: result });
  return result;
}

function capTranscriptSteps(steps, maxSteps = MAX_TRANSCRIPT_STEPS) {
  if (steps.length <= maxSteps) return steps;
  const bucketSize = Math.ceil(steps.length / maxSteps);
  const out = [];
  for (let i = 0; i < steps.length; i += bucketSize) {
    const end = Math.min(i + bucketSize, steps.length);
    let totalTokens = 0;
    let tsMs = steps[end - 1].tsMs;
    for (let j = i; j < end; j += 1) {
      totalTokens += steps[j].tokens;
      if (steps[j].tsMs > tsMs) tsMs = steps[j].tsMs;
    }
    out.push({ tsMs, tokens: totalTokens });
  }
  return out;
}

function readTranscriptStats(filePath) {
  let st;
  try {
    st = statSync(filePath);
    if (!st.isFile()) return null;
  } catch {
    transcriptCache.delete(filePath);
    return null;
  }

  const cached = transcriptCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    // Refresh insertion order for LRU behavior so large swarms do not thrash.
    transcriptCache.delete(filePath);
    transcriptCache.set(filePath, cached);
    return cached;
  }

  const incremental = Boolean(cached && st.size >= cached.offset);
  let startOffset = incremental ? cached.offset : 0;
  let remainder = incremental ? cached.remainder : '';
  let inputTokens = incremental ? cached.inputTokens : 0;
  let outputTokens = incremental ? cached.outputTokens : 0;
  let cacheReadTokens = incremental ? cached.cacheReadTokens : 0;
  let firstTsMs = incremental ? cached.firstTsMs : 0;
  let lastTsMs = incremental ? cached.lastTsMs : 0;
  let steps = incremental ? cached.steps.slice() : [];

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    if (
      !line.includes('"input_tokens"') &&
      !line.includes('"output_tokens"') &&
      !line.includes('"created_at"')
    ) {
      return;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj || typeof obj !== 'object') return;
    const inTok = Number(obj.input_tokens);
    const outTok = Number(obj.output_tokens);
    const cacheTok = Number(obj.cache_read_tokens);
    const safeIn = Number.isFinite(inTok) && inTok > 0 ? inTok : 0;
    const safeOut = Number.isFinite(outTok) && outTok > 0 ? outTok : 0;
    const safeCache = Number.isFinite(cacheTok) && cacheTok > 0 ? cacheTok : 0;
    inputTokens += safeIn;
    outputTokens += safeOut;
    cacheReadTokens += safeCache;

    const tsMs = typeof obj.created_at === 'string' ? Date.parse(obj.created_at) : NaN;
    if (Number.isFinite(tsMs) && tsMs > 0) {
      if (!firstTsMs || tsMs < firstTsMs) firstTsMs = tsMs;
      if (tsMs > lastTsMs) lastTsMs = tsMs;
      if (safeIn + safeOut > 0) {
        steps.push({ tsMs, tokens: safeIn + safeOut });
        if (steps.length > MAX_TRANSCRIPT_STEPS * 2) {
          steps = capTranscriptSteps(steps, MAX_TRANSCRIPT_STEPS);
        }
      }
    }
  };

  let offset = startOffset;
  if (st.size > startOffset) {
    let fd = -1;
    try {
      fd = openSync(filePath, 'r');
      const bufSize = Math.min(TRANSCRIPT_CHUNK_BYTES, st.size - startOffset);
      const buf = Buffer.allocUnsafe(bufSize);
      const decoder = new StringDecoder('utf8');
      while (offset < st.size) {
        const toRead = Math.min(buf.length, st.size - offset);
        const bytesRead = readSync(fd, buf, 0, toRead, offset);
        if (bytesRead <= 0) break;
        offset += bytesRead;
        const chunk = decoder.write(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
        const text = remainder + chunk;
        let lineStart = 0;
        while (true) {
          const nlIdx = text.indexOf('\n', lineStart);
          if (nlIdx === -1) {
            remainder = text.slice(lineStart);
            break;
          }
          processLine(text.slice(lineStart, nlIdx));
          lineStart = nlIdx + 1;
        }
      }
      const tail = decoder.end();
      if (tail) remainder += tail;
    } catch {
      return null;
    } finally {
      if (fd >= 0) {
        try {
          closeSync(fd);
        } catch {
          // ignore close error
        }
      }
    }
  }

  steps = capTranscriptSteps(steps, MAX_TRANSCRIPT_STEPS);

  const entry = {
    mtimeMs: st.mtimeMs,
    size: st.size,
    offset,
    remainder,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    firstTsMs,
    lastTsMs,
    steps,
  };

  if (!transcriptCache.has(filePath) && transcriptCache.size >= MAX_TRANSCRIPT_CACHE) {
    const oldestKey = transcriptCache.keys().next().value;
    if (oldestKey !== undefined) transcriptCache.delete(oldestKey);
  }
  transcriptCache.set(filePath, entry);
  return entry;
}

function readTranscriptStatsSince(filePath, sinceMs) {
  const stats = readTranscriptStats(filePath);
  if (!stats) return null;
  if (!Number.isFinite(sinceMs) || sinceMs <= 0) return stats;
  if (stats.firstTsMs > 0 && stats.firstTsMs >= sinceMs) return stats;
  if (stats.lastTsMs > 0 && stats.lastTsMs < sinceMs) {
    return {
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      firstTsMs: 0,
      lastTsMs: 0,
      steps: [],
    };
  }
  if (stats.firstTsMs === 0 && stats.lastTsMs === 0) {
    if (stats.mtimeMs < sinceMs) {
      return {
        mtimeMs: stats.mtimeMs,
        size: stats.size,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        firstTsMs: 0,
        lastTsMs: 0,
        steps: [],
      };
    }
    return stats;
  }

  const cacheKey = `${filePath}\0${Math.floor(sinceMs)}`;
  const cached = transcriptSinceCache.get(cacheKey);
  if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
    transcriptSinceCache.delete(cacheKey);
    transcriptSinceCache.set(cacheKey, cached);
    return cached;
  }

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let firstTsMs = 0;
  let lastTsMs = 0;
  let steps = [];
  let remainder = '';

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    if (
      !line.includes('"input_tokens"') &&
      !line.includes('"output_tokens"') &&
      !line.includes('"created_at"')
    ) {
      return;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj || typeof obj !== 'object') return;
    const tsMs = typeof obj.created_at === 'string' ? Date.parse(obj.created_at) : NaN;
    if (!Number.isFinite(tsMs) || tsMs < sinceMs) return;
    const inTok = Number(obj.input_tokens);
    const outTok = Number(obj.output_tokens);
    const cacheTok = Number(obj.cache_read_tokens);
    const safeIn = Number.isFinite(inTok) && inTok > 0 ? inTok : 0;
    const safeOut = Number.isFinite(outTok) && outTok > 0 ? outTok : 0;
    const safeCache = Number.isFinite(cacheTok) && cacheTok > 0 ? cacheTok : 0;
    inputTokens += safeIn;
    outputTokens += safeOut;
    cacheReadTokens += safeCache;
    if (!firstTsMs || tsMs < firstTsMs) firstTsMs = tsMs;
    if (tsMs > lastTsMs) lastTsMs = tsMs;
    if (safeIn + safeOut > 0) {
      steps.push({ tsMs, tokens: safeIn + safeOut });
      if (steps.length > MAX_TRANSCRIPT_STEPS * 2) {
        steps = capTranscriptSteps(steps, MAX_TRANSCRIPT_STEPS);
      }
    }
  };

  let fd = -1;
  try {
    fd = openSync(filePath, 'r');
    let offset = 0;
    const bufSize = Math.min(TRANSCRIPT_CHUNK_BYTES, Math.max(1, stats.size));
    const buf = Buffer.allocUnsafe(bufSize);
    const decoder = new StringDecoder('utf8');
    while (offset < stats.size) {
      const toRead = Math.min(buf.length, stats.size - offset);
      const bytesRead = readSync(fd, buf, 0, toRead, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
      const chunk = decoder.write(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
      const text = remainder + chunk;
      let lineStart = 0;
      while (true) {
        const nlIdx = text.indexOf('\n', lineStart);
        if (nlIdx === -1) {
          remainder = text.slice(lineStart);
          break;
        }
        processLine(text.slice(lineStart, nlIdx));
        lineStart = nlIdx + 1;
      }
    }
    const tail = decoder.end();
    if (tail) remainder += tail;
    if (remainder.trim()) processLine(remainder);
  } catch {
    return null;
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }

  steps = capTranscriptSteps(steps, MAX_TRANSCRIPT_STEPS);
  const filtered = {
    mtimeMs: stats.mtimeMs,
    size: stats.size,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    firstTsMs,
    lastTsMs,
    steps,
  };
  if (!transcriptSinceCache.has(cacheKey) && transcriptSinceCache.size >= MAX_TRANSCRIPT_CACHE) {
    const oldestKey = transcriptSinceCache.keys().next().value;
    if (oldestKey !== undefined) transcriptSinceCache.delete(oldestKey);
  }
  transcriptSinceCache.set(cacheKey, filtered);
  return filtered;
}

function parseIsoMs(value) {
  if (typeof value !== 'string' || !value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function isSwarmMemberWorking(member) {
  if (!member || typeof member !== 'object') return false;
  if (member.killed === true) return false;
  const state = typeof member.state === 'string' ? member.state.trim().toLowerCase() : '';
  if (state === 'working') return true;
  const phase = typeof member.phase === 'string' ? member.phase.trim().toUpperCase() : '';
  const wakeMode = typeof member.wake_mode === 'string' ? member.wake_mode.trim().toLowerCase() : '';
  if (phase === 'RUNNING' && wakeMode === 'working') return true;
  return false;
}

function computeTelemetry(appData, convId, book, swarmMembers, fileBirthtimeMs, meta = {}) {
  const nowMs = Date.now();
  // Bucket the clock used for sliding-window rate denominators so back-to-back
  // GET and /wait calls see the same ETag when no files changed on disk.
  const rateNowMs = Math.floor(nowMs / 10_000) * 10_000;
  const bookExists = meta.exists !== false;
  const explicitEmptySeats = Boolean(meta.explicitEmptySeats);
  const fileMtimeMs = Number(meta.fileMtimeMs) || 0;
  const sessionStartMs =
    Number.isFinite(Number(meta.sessionStartMs)) && Number(meta.sessionStartMs) > 0
      ? Number(meta.sessionStartMs)
      : bookExists
        ? resolveSessionStartMs(book, fileBirthtimeMs, fileMtimeMs)
        : 0;

  const allowedMembers = bookExists ? buildAllowedHotboxMembers(book, explicitEmptySeats) : new Set();
  const seatNames = bookExists && !explicitEmptySeats ? buildAllowedHotboxSeats(book) : new Set();
  const convIds = new Set();
  const seatByConvId = new Map();
  // Scope strictly to current Hotbox session members (never the parent coordinator
  // conversation or unrelated swarm workers sharing the same parent conversation).
  if (bookExists && allowedMembers.size > 0 && swarmMembers && typeof swarmMembers === 'object') {
    for (const [memberName, member] of Object.entries(swarmMembers)) {
      const lowerName = String(memberName || '').trim().toLowerCase();
      if (!lowerName || !allowedMembers.has(lowerName)) continue;
      const mId = typeof member?.conversation_id === 'string' ? member.conversation_id.trim() : '';
      if (!mId || !CONV_ID_RE.test(mId)) continue;
      if (convId && mId === convId) continue;
      convIds.add(mId);
      if (seatNames.has(lowerName)) {
        seatByConvId.set(mId, lowerName);
      }
    }
  }

  let transcriptTokens = 0;
  let cacheReadTokens = 0;
  let latestTranscriptMs = 0;
  const allSteps = [];
  const seatTokens = {};

  for (const s of book.seats || []) {
    if (Number.isFinite(Number(s.tokens)) && Number(s.tokens) > 0) {
      seatTokens[s.name] = Math.floor(Number(s.tokens));
    }
  }

  for (const cid of convIds) {
    const tPath = brainDirPath(appData, cid, '.system_generated', 'logs', 'transcript.jsonl');
    if (!tPath || !existsSync(tPath) || !isWithinBrain(appData, tPath)) continue;
    const stats = readTranscriptStatsSince(tPath, sessionStartMs);
    if (!stats) continue;
    const cidTokens = stats.inputTokens + stats.outputTokens;
    transcriptTokens += cidTokens;
    cacheReadTokens += stats.cacheReadTokens;
    const matchedSeat = seatByConvId.get(cid);
    if (matchedSeat && cidTokens > 0 && seatTokens[matchedSeat] === undefined) {
      seatTokens[matchedSeat] = Math.round(cidTokens);
    }
    if (stats.lastTsMs > latestTranscriptMs) latestTranscriptMs = stats.lastTsMs;
    if (cidTokens > 0 && stats.mtimeMs > latestTranscriptMs) latestTranscriptMs = stats.mtimeMs;
    for (let i = 0; i < stats.steps.length; i += 1) {
      allSteps.push(stats.steps[i]);
    }
  }

  const puffTokens = Number(book.puffTokens || 0);
  const tokensCrunched = Math.max(0, Math.round(transcriptTokens + puffTokens));
  const smokeDensityPct = Math.min(100, Math.round((tokensCrunched / 2_000_000) * 100));

  const seshDurationMs = sessionStartMs > 0 ? Math.max(0, nowMs - sessionStartMs) : 0;

  // Rotation frequency (passes/min, 2 decimal precision)
  const eventTimes = [];
  for (const t of book.passTimestamps) {
    const ms = parseIsoMs(t);
    if (ms > 0) eventTimes.push(ms);
  }
  for (const e of book.entries) {
    const ms = parseIsoMs(e.timestamp);
    if (ms > 0) eventTimes.push(ms);
  }
  eventTimes.sort((a, b) => a - b);

  let rotationFrequency = 0;
  if (eventTimes.length > 0) {
    const recentCutoff = rateNowMs - TEN_MIN_MS;
    const recentEvents = eventTimes.filter((ms) => ms >= recentCutoff);
    if (recentEvents.length > 0) {
      const spanMin = Math.min(10, Math.max(1, (Math.max(rateNowMs, recentEvents[0]) - recentEvents[0]) / 60_000));
      rotationFrequency = recentEvents.length / spanMin;
    } else {
      const spanMin = Math.max(1, seshDurationMs / 60_000);
      rotationFrequency = eventTimes.length / spanMin;
    }
  }
  rotationFrequency = Math.round(rotationFrequency * 100) / 100;

  // Puff rate (tok/s from last 5 min of transcript steps, or session average)
  let puffRate = 0;
  const fiveMinCutoff = rateNowMs - FIVE_MIN_MS;
  let recentStepTokens = 0;
  let oldestRecentStepMs = 0;
  for (let i = 0; i < allSteps.length; i += 1) {
    const s = allSteps[i];
    if (s.tsMs >= fiveMinCutoff) {
      recentStepTokens += s.tokens;
      if (!oldestRecentStepMs || s.tsMs < oldestRecentStepMs) oldestRecentStepMs = s.tsMs;
    }
  }
  if (recentStepTokens > 0) {
    const spanSec = Math.max(10, Math.min(300, (Math.max(rateNowMs, oldestRecentStepMs) - oldestRecentStepMs) / 1000));
    puffRate = recentStepTokens / spanSec;
  } else if (tokensCrunched > 0 && seshDurationMs > 0) {
    puffRate = tokensCrunched / Math.max(1, Math.floor(seshDurationMs / 10_000) * 10);
  }
  puffRate = puffRate >= 100 ? Math.round(puffRate) : Math.round(puffRate * 10) / 10;

  // Collective conscious (0-100: Synced / Strong / Debating / Fractured)
  const barStatus = book.targetBar?.status || 'grinding';
  let consciousScore = barStatus === 'proud' ? 55 : barStatus === 'shame' ? 15 : 35;
  let crownedCount = 0;
  let johnCount = 0;
  let dispatchCount = 0;
  const activeSeats = new Set();
  for (const e of book.entries) {
    if (e.seat) activeSeats.add(e.seat);
    if (e.kind === 'john-of-all-johns') crownedCount += 1;
    else if (e.kind === 'john') johnCount += 1;
    else if (e.kind === 'dispatch') dispatchCount += 1;
  }
  consciousScore += Math.min(25, crownedCount * 15);
  consciousScore += Math.min(10, (johnCount + dispatchCount) * 3);
  if (book.seats.length > 0) {
    consciousScore += Math.round((Math.min(activeSeats.size, book.seats.length) / book.seats.length) * 10);
  }
  const consciousPct = Math.max(0, Math.min(100, consciousScore));
  const consciousLabel =
    consciousPct >= 80
      ? 'Synced'
      : consciousPct >= 60
        ? 'Strong'
        : consciousPct >= 35
          ? 'Debating'
          : 'Fractured';

  // Collected ash level (0-100, buildup since last ashAt reset)
  const ashAtMs = parseIsoMs(book.ashAt);
  const ashBaseMs = ashAtMs || sessionStartMs || nowMs;
  const elapsedAshMin = Math.max(0, (nowMs - ashBaseMs) / 60_000);
  let entriesSinceAsh = 0;
  for (const e of book.entries) {
    const ms = parseIsoMs(e.timestamp);
    if (ms > ashBaseMs) entriesSinceAsh += 1;
  }
  let tokensSinceAsh = 0;
  if (ashAtMs > 0) {
    for (let i = 0; i < allSteps.length; i += 1) {
      if (allSteps[i].tsMs > ashAtMs) tokensSinceAsh += allSteps[i].tokens;
    }
  } else {
    tokensSinceAsh = tokensCrunched;
  }
  const ashOffset = Number(book.ashOffset || 0);
  const hasAshActivity = tokensSinceAsh > 0 || entriesSinceAsh > 0 || ashOffset > 0;
  const ashRaw = hasAshActivity
    ? Math.min(50, Math.round(elapsedAshMin * 1.5)) +
      Math.min(35, entriesSinceAsh * 4) +
      Math.min(25, Math.round((tokensSinceAsh / 500_000) * 25)) +
      ashOffset
    : 0;
  const ashPct = Math.max(0, Math.min(100, ashRaw));
  const ashLabel =
    ashPct >= 75 ? 'Heavy' : ashPct >= 45 ? 'Building' : ashPct >= 20 ? 'Light' : 'Clean';

  const inTheBlunt =
    book.inTheBlunt || book.topic || book.targetBar?.label || 'Waiting to spark';

  let workingSwarmCount = 0;
  if (bookExists && allowedMembers.size > 0 && swarmMembers && typeof swarmMembers === 'object') {
    for (const [name, member] of Object.entries(swarmMembers)) {
      const lowerName = String(name || '').trim().toLowerCase();
      if (!lowerName || lowerName === 'coordinator' || !allowedMembers.has(lowerName)) continue;
      if (isSwarmMemberWorking(member)) workingSwarmCount += 1;
    }
  }
  let activeBuildersCount = 0;
  if (Array.isArray(book.dispatchedBuilders)) {
    for (const b of book.dispatchedBuilders) {
      const st = typeof b?.status === 'string' ? b.status.trim().toLowerCase() : '';
      if (ACTIVE_BUILDER_STATUSES.has(st)) activeBuildersCount += 1;
    }
  }
  const hasBookSession =
    book.entries.length > 0 ||
    activeBuildersCount > 0 ||
    Boolean(
      book.inTheBlunt ||
      (book.topic && !/^Session [0-9a-f]{8}$/i.test(book.topic)) ||
      (book.targetBar?.label && book.targetBar.label !== 'Target Bar')
    );
  const activeWorkersCount = hasBookSession ? workingSwarmCount + activeBuildersCount : 0;

  const bookUpdatedMs = parseIsoMs(book.updatedAt);
  const boardLatestMs = Number(meta.boardLatestMs) || 0;
  const lastActivityMs = Math.max(
    0,
    bookUpdatedMs,
    fileMtimeMs,
    boardLatestMs,
    latestTranscriptMs
  );
  const lastActivityAt = lastActivityMs > 0 ? new Date(lastActivityMs).toISOString() : '';
  const isActive =
    hasBookSession &&
    (workingSwarmCount > 0 || (lastActivityMs > 0 && nowMs - lastActivityMs <= ACTIVE_WINDOW_MS));
  const statusLabel = isActive ? 'Active' : 'Idle';

  return {
    inTheBlunt,
    tokensCrunched,
    cacheReadTokens: Math.max(0, Math.round(cacheReadTokens)),
    smokeDensityPct,
    rotationFrequency,
    puffRate,
    collectiveConscious: { pct: consciousPct, label: consciousLabel },
    collectedAshLevel: { pct: ashPct, label: ashLabel },
    seshDurationMs,
    holdingContext: Boolean(book.holdingContext),
    puffCount: Number(book.puffCount || 0),
    isActive,
    activeWorkersCount,
    statusLabel,
    lastActivityAt,
    seatTokens,
  };
}

function writeBookAtomic(appData, convId, book) {
  const convDir = brainDirPath(appData, convId);
  if (!convDir) throw new Error('Invalid conversation directory');
  mkdirSync(convDir, { recursive: true });
  const targetPath = join(convDir, 'john-book.json');
  const tmpPath = join(convDir, `.john-book.${process.pid}.${Date.now()}.tmp`);
  const payload = JSON.stringify(book, null, 2) + '\n';
  try {
    writeFileSync(tmpPath, payload, { encoding: 'utf-8', mode: 0o600 });
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function nextEntryId(entries) {
  let maxNum = 0;
  for (const e of entries) {
    const m = /^e-(\d+)$/.exec(String(e?.id || ''));
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `e-${String(maxNum + 1).padStart(3, '0')}`;
}

function recordPassTimestamp(book, nowIso) {
  if (!Array.isArray(book.passTimestamps)) book.passTimestamps = [];
  book.passTimestamps.push(nowIso);
  if (book.passTimestamps.length > MAX_PASS_TIMESTAMPS) {
    book.passTimestamps = book.passTimestamps.slice(-MAX_PASS_TIMESTAMPS);
  }
}

function computeEtag(payload) {
  const stableTelemetry = payload.telemetry
    ? { ...payload.telemetry, seshDurationMs: Math.floor((payload.telemetry.seshDurationMs || 0) / 60_000) }
    : null;
  return createHash('sha256')
    .update(JSON.stringify({ ...payload, telemetry: stableTelemetry }))
    .digest('hex')
    .slice(0, 24);
}

function jsonError(status, message) {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    contentType: 'application/json; charset=utf-8',
    status,
  });
}

// Lock the first fallback conversationId found so polls stay pinned to one book
// instead of hopping whenever another session touches its john-book.json.
let lockedFallbackConvId = '';

function resolveConvId(data, appData, app) {
  const raw = typeof data?.conversationId === 'string' ? data.conversationId.trim() : '';
  const cfg = typeof app.config.conversationId === 'string' ? app.config.conversationId.trim() : '';
  const explicit = raw || cfg;
  if (explicit) {
    if (!CONV_ID_RE.test(explicit)) return { valid: false, convId: explicit };
    return { valid: true, convId: explicit };
  }
  if (lockedFallbackConvId && CONV_ID_RE.test(lockedFallbackConvId)) {
    return { valid: true, convId: lockedFallbackConvId };
  }
  const fallback = findMostRecentBookConvId(appData);
  if (fallback) {
    lockedFallbackConvId = fallback;
  }
  return { valid: true, convId: fallback };
}

const AVATAR_ALIASES = {
  'homeless-man': 'diogenes',
  schizophrenic: 'schizo',
  'site-auditor': 'kali-site-auditor',
  'kali-neon-orchestrator': 'kali-orchestrator-skill',
};

function handleAvatarRequest(pathname, res) {
  const match = /^\/avatars\/([^/]+)\.png$/.exec(pathname);
  if (!match) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  let decoded = '';
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Invalid avatar name');
    return;
  }
  if (decoded.includes('..') || decoded.includes('/') || decoded.includes('\\')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Invalid avatar name');
    return;
  }
  const name = decoded.trim().toLowerCase().replace(/^@+/, '');
  if (!AVATAR_NAME_RE.test(name)) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Invalid avatar name');
    return;
  }

  const candidates = [name];
  const alias = AVATAR_ALIASES[name];
  if (alias) candidates.push(alias);
  const base = name.replace(/[-_]?\d+$/, '');
  if (base && base !== name) {
    candidates.push(base);
    if (AVATAR_ALIASES[base]) candidates.push(AVATAR_ALIASES[base]);
  }

  let buf = null;
  for (const slug of candidates) {
    if (!AVATAR_NAME_RE.test(slug)) continue;
    buf = readPngAsset(AVATARS_DIR, join(AVATARS_DIR, `${slug}.png`));
    if (buf) break;
  }
  if (!buf) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'image/png', ...PNG_HEADERS });
  res.end(buf);
}

function buildBookPayload(appData, convId, precomputed) {
  const bookInfo = precomputed || readBook(appData, convId);
  const { exists, fileMtimeMs, fileBirthtimeMs } = bookInfo;
  let book = bookInfo.data;
  const {
    swarmMembers: rawSwarmMembers,
    allSwarmMembers: rawAllSwarmMembers,
    swarmBoard: rawSwarmBoard,
    boardIndex,
    seqTimes,
  } = readSwarmMeta(appData, convId);
  if (book && Array.isArray(book.entries) && book.entries.length > 0) {
    let hydrated = false;
    const nextEntries = book.entries.map((entry) => {
      if (!entry || typeof entry !== 'object' || entry.timestamp) return entry;
      const direct = entry.createdAt || entry.time || entry.ts || '';
      const seqNum =
        Number(entry.seq) ||
        (typeof entry.id === 'string' && /^e-(\d+)$/.test(entry.id) ? Number(entry.id.slice(2)) : 0);
      const fallback = direct || (seqNum > 0 && seqTimes && seqTimes[seqNum]) || '';
      if (!fallback) return entry;
      hydrated = true;
      return { ...entry, timestamp: fallback };
    });
    if (hydrated) book = { ...book, entries: nextEntries };
  }
  const sessionStartMs = exists ? resolveSessionStartMs(book, fileBirthtimeMs, fileMtimeMs) : 0;
  const swarmBoard =
    !exists || bookInfo.explicitEmptySeats
      ? []
      : filterHotboxSwarmBoard(rawSwarmBoard, book, sessionStartMs);
  const boardSummary =
    !exists || bookInfo.explicitEmptySeats
      ? { count: 0, latestMs: 0 }
      : summarizeHotboxBoardIndex(boardIndex, book, sessionStartMs);
  const swarmHead = boardSummary.count;
  const swarmMembers =
    !exists || bookInfo.explicitEmptySeats
      ? {}
      : filterHotboxSwarmMembers(rawSwarmMembers, book, bookInfo.explicitEmptySeats);
  const allHotboxSwarmMembers =
    !exists || bookInfo.explicitEmptySeats
      ? {}
      : filterHotboxSwarmMembers(rawAllSwarmMembers || rawSwarmMembers, book, bookInfo.explicitEmptySeats);
  const telemetry = computeTelemetry(appData, convId, book, allHotboxSwarmMembers, fileBirthtimeMs, {
    exists,
    explicitEmptySeats: bookInfo.explicitEmptySeats,
    fileMtimeMs,
    boardLatestMs: boardSummary.latestMs,
    sessionStartMs,
  });
  let cssVersion = 0;
  let jsVersion = 0;
  try {
    cssVersion = Math.floor(statSync(join(__dirname, 'styles.css')).mtimeMs);
  } catch {}
  try {
    jsVersion = Math.floor(statSync(join(__dirname, 'app.js')).mtimeMs);
  } catch {}
  const etag = computeEtag({
    convId,
    exists,
    data: book,
    swarmMembers,
    swarmHead,
    swarmBoard,
    telemetry,
    cssVersion,
    jsVersion,
  });
  return {
    ok: true,
    convId,
    exists,
    data: book,
    swarmMembers,
    swarmHead,
    swarmBoard,
    telemetry,
    etag,
    cssVersion,
    jsVersion,
  };
}

// Per-conversation refcounted fs.watch pool and instant wakeup waiters.
const convWatchPools = new Map();

// Watch Hotbox static assets so open panes live-reload CSS/JS on every edit.
let assetWatchDebounceTimer = null;
try {
  watch(__dirname, { persistent: false }, (_eventType, filename) => {
    const name = filename ? String(filename) : '';
    if (name && name !== 'styles.css' && name !== 'app.js' && name !== 'index.html') return;
    if (assetWatchDebounceTimer) clearTimeout(assetWatchDebounceTimer);
    assetWatchDebounceTimer = setTimeout(() => {
      assetWatchDebounceTimer = null;
      for (const pool of convWatchPools.values()) {
        for (const fn of [...pool.waiters]) {
          try {
            fn();
          } catch {
            // ignore waiter error
          }
        }
      }
    }, 80);
  });
} catch {
  // ignore asset watch failure
}

function closeWatchPool(convId, pool) {
  if (pool.debounceTimer) {
    clearTimeout(pool.debounceTimer);
    pool.debounceTimer = null;
  }
  for (const w of pool.watchers) {
    try {
      w.close();
    } catch {
      // ignore watcher close error
    }
  }
  pool.watchers.length = 0;
  if (convWatchPools.get(convId) === pool) {
    convWatchPools.delete(convId);
  }
}

function openWatchersForConv(appData, convId, pool) {
  const scheduleFsWake = () => {
    if (pool.debounceTimer) clearTimeout(pool.debounceTimer);
    pool.debounceTimer = setTimeout(() => {
      pool.debounceTimer = null;
      for (const fn of [...pool.waiters]) {
        try {
          fn();
        } catch {
          // ignore waiter error
        }
      }
    }, WATCH_DEBOUNCE_MS);
  };

  const addDirWatcher = (dirPath, filterFn) => {
    if (!dirPath || !existsSync(dirPath)) return;
    if (dirPath !== join(appData, 'brain') && !isWithinBrain(appData, dirPath)) return;
    try {
      const w = watch(dirPath, { persistent: false }, (_eventType, filename) => {
        if (filterFn && filename && !filterFn(String(filename))) return;
        scheduleFsWake();
      });
      w.on('error', () => {
        // swallow watcher errors (ENOENT/EMFILE) so sidecar stays alive
      });
      pool.watchers.push(w);
    } catch {
      // directory may not exist yet or platform watch limit reached
    }
  };

  if (!convId || !CONV_ID_RE.test(convId)) {
    // Watch brain root when no book exists yet so the first book creation wakes waiters.
    addDirWatcher(join(appData, 'brain'), null);
    return;
  }

  const convDir = brainDirPath(appData, convId);
  const swarmDir = brainDirPath(appData, convId, '.system_generated', 'swarm');
  const logsDir = brainDirPath(appData, convId, '.system_generated', 'logs');

  // Watch parent dir for john-book.json and .system_generated so atomic renames and new creations wake immediately.
  addDirWatcher(convDir, (name) => name === 'john-book.json' || name === '.system_generated');
  addDirWatcher(swarmDir, null);
  addDirWatcher(logsDir, null);
}

function acquireBookWaiter(appData, convId, onWake) {
  const key = convId || '__default__';
  let pool = convWatchPools.get(key);
  if (!pool) {
    pool = { waiters: new Set(), watchers: [], debounceTimer: null };
    convWatchPools.set(key, pool);
    openWatchersForConv(appData, convId, pool);
  }
  pool.waiters.add(onWake);
  return () => {
    pool.waiters.delete(onWake);
    if (pool.waiters.size === 0) {
      closeWatchPool(key, pool);
    }
  };
}

function notifyBookChanged(convId) {
  const keys = convId ? [convId, '__default__'] : ['__default__'];
  for (const key of keys) {
    const pool = convWatchPools.get(key);
    if (!pool) continue;
    if (pool.debounceTimer) {
      clearTimeout(pool.debounceTimer);
      pool.debounceTimer = null;
    }
    for (const fn of [...pool.waiters]) {
      try {
        fn();
      } catch {
        // ignore waiter error
      }
    }
  }
}

function clampWaitTimeout(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_WAIT_TIMEOUT_MS;
  return Math.max(MIN_WAIT_TIMEOUT_MS, Math.min(MAX_WAIT_TIMEOUT_MS, Math.floor(n)));
}

function waitForBookUpdate(data, signal) {
  let appData;
  let convId = '';
  let clientEtag = '';
  let timeoutMs = DEFAULT_WAIT_TIMEOUT_MS;
  let initial;
  try {
    appData = findAppDataDir();
    const resolved = resolveConvId(data, appData, app);
    if (!resolved.valid) {
      return Promise.resolve({ status: 400, body: { ok: false, error: 'Invalid conversationId' } });
    }
    convId = resolved.convId;
    clientEtag = typeof data?.etag === 'string' ? data.etag.trim() : '';
    timeoutMs = clampWaitTimeout(data?.timeout);
    initial = buildBookPayload(appData, convId);
  } catch (err) {
    return Promise.resolve({
      status: 500,
      body: { ok: false, error: err?.message || 'Wait failed' },
    });
  }
  if (!clientEtag || initial.etag !== clientEtag) {
    return Promise.resolve({ status: 200, body: initial });
  }
  if (signal?.aborted) {
    return Promise.resolve({
      status: 200,
      body: { ok: true, convId, exists: initial.exists, unchanged: true, etag: initial.etag },
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let releaseWaiter = null;

    const finish = (body) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (releaseWaiter) {
        releaseWaiter();
        releaseWaiter = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve({ status: 200, body });
    };

    const onAbort = () => {
      finish({ ok: true, convId, exists: initial.exists, unchanged: true, etag: initial.etag });
    };

    const checkForChange = () => {
      if (settled) return;
      try {
        const latestResolved = convId ? { valid: true, convId } : resolveConvId(data, appData, app);
        const activeConvId = latestResolved.valid ? latestResolved.convId : convId;
        const next = buildBookPayload(appData, activeConvId);
        if (next.etag !== clientEtag) {
          finish(next);
        }
      } catch {
        // Resolve unchanged so a transient read error never leaves a waiter hanging.
        finish({ ok: true, convId, exists: initial.exists, unchanged: true, etag: initial.etag });
      }
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    releaseWaiter = acquireBookWaiter(appData, convId, checkForChange);
    timer = setTimeout(() => {
      if (settled) return;
      try {
        const latestResolved = convId ? { valid: true, convId } : resolveConvId(data, appData, app);
        const activeConvId = latestResolved.valid ? latestResolved.convId : convId;
        const finalSnap = buildBookPayload(appData, activeConvId);
        if (finalSnap.etag !== clientEtag) {
          finish(finalSnap);
        } else {
          finish({
            ok: true,
            convId: activeConvId,
            exists: finalSnap.exists,
            unchanged: true,
            etag: finalSnap.etag,
          });
        }
      } catch {
        finish({ ok: true, convId, exists: initial.exists, unchanged: true, etag: initial.etag });
      }
    }, timeoutMs);
  });
}

function handleWaitRequest(urlObj, req, res) {
  const data = {};
  for (const [key, value] of urlObj.searchParams.entries()) {
    if (key.toLowerCase() !== 'token') {
      data[key] = value;
    }
  }
  const ac = new AbortController();
  // Listen on res close and req aborted so premature client disconnects release
  // the waiter without falsely aborting on normal GET request-stream completion.
  const onClose = () => {
    if (!res.writableEnded) ac.abort();
  };
  res.on('close', onClose);
  req.on('aborted', onClose);

  waitForBookUpdate(data, ac.signal)
    .then(({ status, body }) => {
      res.off('close', onClose);
      req.off('aborted', onClose);
      if (ac.signal.aborted || res.writableEnded || res.destroyed) return;
      const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      };
      if (body?.etag) headers.ETag = body.etag;
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    })
    .catch((err) => {
      res.off('close', onClose);
      req.off('aborted', onClose);
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Wait failed' }));
    });
}

const app = new SidecarApp();

app.page('/', () => {
  let html = readFileSync(join(__dirname, 'index.html'), 'utf-8');
  let cssV = Date.now();
  let jsV = cssV;
  try {
    cssV = Math.floor(statSync(join(__dirname, 'styles.css')).mtimeMs);
  } catch {}
  try {
    jsV = Math.floor(statSync(join(__dirname, 'app.js')).mtimeMs);
  } catch {}
  html = html.replace('href="/styles.css"', `href="/styles.css?v=${cssV}"`);
  html = html.replace('src="/app.js"', `src="/app.js?v=${jsV}"`);
  return html;
});

for (const [route, [filePath, contentType]] of Object.entries(STATIC)) {
  app.api(
    route,
    () =>
      new Response(readFileSync(filePath, 'utf-8'), {
        contentType,
        headers: { 'Cache-Control': 'no-store' },
      }),
    'GET'
  );
}

app.api(
  '/joint.png',
  () => {
    const buf = readPngAsset(ASSETS_DIR, JOINT_PNG_PATH);
    if (!buf) {
      return new Response('Not found', { contentType: 'text/plain; charset=utf-8', status: 404 });
    }
    return new Response(buf, { contentType: 'image/png', headers: PNG_HEADERS });
  },
  'GET'
);

app.api(
  '/api/john-book',
  (data) => {
    const appData = findAppDataDir();
    const resolved = resolveConvId(data, appData, app);
    if (!resolved.valid) {
      return jsonError(400, 'Invalid conversationId');
    }
    const payload = buildBookPayload(appData, resolved.convId);
    const body =
      data.etag && data.etag === payload.etag
        ? {
            ok: true,
            convId: payload.convId,
            exists: payload.exists,
            unchanged: true,
            etag: payload.etag,
          }
        : payload;

    // Prevent webview HTTP caching so background polls always hit live disk state.
    return new Response(JSON.stringify(body), {
      contentType: 'application/json; charset=utf-8',
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        ...(payload.etag ? { ETag: payload.etag } : {}),
      },
    });
  },
  'GET'
);

app.api(
  '/api/john-book/wait',
  async (data) => {
    const { status, body } = await waitForBookUpdate(data, null);
    return new Response(JSON.stringify(body), {
      contentType: 'application/json; charset=utf-8',
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
  },
  'GET'
);

app.api(
  '/api/john-book',
  (data) => {
    const appData = findAppDataDir();
    const resolved = resolveConvId(data, appData, app);
    if (!resolved.valid || !resolved.convId) {
      return jsonError(400, 'Valid conversationId is required');
    }
    const convId = resolved.convId;
    const action = typeof data.action === 'string' ? data.action.trim() : '';
    if (!action) {
      return jsonError(400, 'Missing action');
    }

    const { data: book, fileBirthtimeMs } = readBook(appData, convId);
    const now = new Date().toISOString();
    if (!book.createdAt) book.createdAt = now;

    if (action === 'append') {
      const text = typeof data.text === 'string' ? data.text.trim() : '';
      if (!text) return jsonError(400, 'Entry text is required');
      const kind = VALID_KINDS.has(data.kind) ? data.kind : 'note';
      const seat =
        typeof data.seat === 'string' && data.seat.trim()
          ? data.seat.trim().toLowerCase()
          : book.activeHolder || book.seats[0]?.name || 'dre';
      const title = typeof data.title === 'string' ? data.title.trim() : '';
      const round =
        Number.isFinite(Number(data.round)) && Number(data.round) >= 1
          ? Math.floor(Number(data.round))
          : book.round;

      const entry = {
        id: nextEntryId(book.entries),
        round,
        seat,
        kind,
        title,
        text,
        timestamp: now,
      };
      book.entries.push(entry);

      if (kind === 'dispatch' && typeof data.builderName === 'string' && data.builderName.trim()) {
        book.dispatchedBuilders.push({
          name: data.builderName.trim(),
          johnTitle: title || text.slice(0, 64),
          status:
            typeof data.builderStatus === 'string' && data.builderStatus.trim()
              ? data.builderStatus.trim()
              : 'working',
          model:
            typeof data.builderModel === 'string' && data.builderModel.trim()
              ? data.builderModel.trim()
              : 'default',
          timestamp: now,
        });
      }
    } else if (action === 'crown') {
      const targetId =
        typeof data.id === 'string'
          ? data.id.trim()
          : typeof data.entryId === 'string'
            ? data.entryId.trim()
            : '';
      const entry = book.entries.find((e) => e.id === targetId);
      if (!entry) return jsonError(404, 'Entry not found');
      if (data.uncrown === true) {
        entry.kind = 'john';
      } else {
        entry.kind = 'john-of-all-johns';
      }
    } else if (action === 'pass') {
      const targetSeat =
        typeof data.seat === 'string' && data.seat.trim()
          ? data.seat.trim().toLowerCase()
          : typeof data.to === 'string'
            ? data.to.trim().toLowerCase()
            : '';
      if (targetSeat) {
        const match = book.seats.find((s) => s.name === targetSeat);
        if (!match) return jsonError(400, `Unknown seat: ${targetSeat}`);
        book.activeHolder = match.name;
      } else if (book.seats.length > 0) {
        const curIdx = book.seats.findIndex((s) => s.name === book.activeHolder);
        const nextIdx = curIdx >= 0 ? (curIdx + 1) % book.seats.length : 0;
        if (curIdx >= 0 && nextIdx === 0) {
          book.round = (Number(book.round) || 1) + 1;
        }
        book.activeHolder = book.seats[nextIdx].name;
      }
      recordPassTimestamp(book, now);
    } else if (action === 'nextRound') {
      book.round = (Number(book.round) || 1) + 1;
      if (book.seats.length > 0) {
        book.activeHolder = book.seats[0].name;
      }
      recordPassTimestamp(book, now);
    } else if (action === 'addSeat') {
      const rawName = typeof data.name === 'string' ? data.name.trim().toLowerCase() : '';
      if (!SEAT_NAME_RE.test(rawName)) {
        return jsonError(400, 'Seat name must match ^[a-z0-9][a-z0-9_-]{0,31}$');
      }
      if (book.seats.some((s) => s.name === rawName)) {
        return jsonError(409, `Seat already exists: ${rawName}`);
      }
      const role = typeof data.role === 'string' && data.role.trim() ? data.role.trim().slice(0, 64) : 'Custom Seat';
      const icon =
        typeof data.icon === 'string' && data.icon.trim()
          ? data.icon.trim().slice(0, 2).toUpperCase()
          : rawName.slice(0, 1).toUpperCase();
      book.seats.push({ name: rawName, role, icon });
      if (!book.activeHolder) book.activeHolder = rawName;
    } else if (action === 'removeSeat') {
      const rawName = typeof data.name === 'string' ? data.name.trim().toLowerCase() : '';
      const idx = book.seats.findIndex((s) => s.name === rawName);
      if (idx < 0) return jsonError(404, `Seat not found: ${rawName}`);
      if (book.seats.length <= 1) return jsonError(400, 'Cannot remove the last seat');
      book.seats.splice(idx, 1);
      if (book.activeHolder === rawName) {
        book.activeHolder = book.seats[Math.min(idx, book.seats.length - 1)].name;
      }
    } else if (action === 'setTargetBar') {
      if (typeof data.status === 'string' && data.status.trim()) {
        const st = data.status.trim().toLowerCase();
        if (!VALID_BAR_STATUS.has(st)) {
          return jsonError(400, 'status must be shame, grinding, or proud');
        }
        book.targetBar.status = st;
      }
      if (typeof data.label === 'string' && data.label.trim()) {
        book.targetBar.label = data.label.trim().slice(0, 120);
      }
      if (typeof data.current === 'string' && data.current.trim()) {
        book.targetBar.current = data.current.trim().slice(0, 120);
      }
      if (typeof data.target === 'string' && data.target.trim()) {
        book.targetBar.target = data.target.trim().slice(0, 120);
      }
    } else if (action === 'setInTheBlunt') {
      const text = typeof data.text === 'string' ? data.text.trim().slice(0, 240) : '';
      book.inTheBlunt = text;
    } else if (action === 'hold') {
      if (typeof data.holding === 'boolean') {
        book.holdingContext = data.holding;
      } else {
        book.holdingContext = !book.holdingContext;
      }
    } else if (action === 'puff') {
      const rawTokens = data.tokens !== undefined ? Number(data.tokens) : 25000;
      const addTokens =
        Number.isFinite(rawTokens) && rawTokens >= 0
          ? Math.min(10_000_000, Math.floor(rawTokens))
          : 25000;
      book.puffCount = (Number(book.puffCount) || 0) + 1;
      book.puffTokens = (Number(book.puffTokens) || 0) + addTokens;
      const noteText = typeof data.note === 'string' ? data.note.trim() : '';
      if (noteText || data.log === true) {
        book.entries.push({
          id: nextEntryId(book.entries),
          round: book.round,
          seat:
            typeof data.seat === 'string' && data.seat.trim()
              ? data.seat.trim().toLowerCase()
              : book.activeHolder || 'dre',
          kind: 'note',
          title: 'Puff',
          text: noteText || `Took a puff (+${addTokens.toLocaleString('en-US')} tokens)`,
          timestamp: now,
        });
      }
    } else if (action === 'ash') {
      book.ashAt = now;
      book.ashOffset = 0;
      book.entries.push({
        id: nextEntryId(book.entries),
        round: book.round,
        seat:
          typeof data.seat === 'string' && data.seat.trim()
            ? data.seat.trim().toLowerCase()
            : book.activeHolder || 'dre',
        kind: 'note',
        title: 'Ash Checkpoint',
        text: 'Ashed context checkpoint',
        timestamp: now,
      });
    } else {
      return jsonError(400, `Unsupported action: ${action}`);
    }

    book.updatedAt = now;
    writeBookAtomic(appData, convId, book);
    notifyBookChanged(convId);

    const payload = buildBookPayload(appData, convId);
    return new Response(JSON.stringify(payload), {
      contentType: 'application/json; charset=utf-8',
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        ...(payload.etag ? { ETag: payload.etag } : {}),
      },
    });
  },
  'POST'
);

function createSelfReloadWatcher(filePath, opts = {}) {
  const intervalMs =
    Number.isFinite(Number(opts.intervalMs)) && Number(opts.intervalMs) >= 100
      ? Math.floor(Number(opts.intervalMs))
      : SELF_WATCH_INTERVAL_MS;
  const statFn = typeof opts.statFn === 'function' ? opts.statFn : statSync;
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : () => {};

  const readSig = () => {
    try {
      const st = statFn(filePath);
      if (!st || (typeof st.isFile === 'function' && !st.isFile())) return null;
      return { mtimeMs: Number(st.mtimeMs) || 0, size: Number(st.size) || 0 };
    } catch {
      return null;
    }
  };

  let initial = readSig();
  let triggered = false;
  let timer = null;

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const checkNow = () => {
    if (triggered) return false;
    const next = readSig();
    if (!next) return false;
    if (!initial) {
      initial = next;
      return false;
    }
    if (next.mtimeMs !== initial.mtimeMs || next.size !== initial.size) {
      triggered = true;
      stop();
      onChange({ prev: initial, next });
      return true;
    }
    return false;
  };

  if (opts.autoStart !== false && typeof setInterval === 'function') {
    timer = setInterval(checkNow, intervalMs);
    timer.unref?.();
  }

  return {
    stop,
    checkNow,
    getInitial: () => initial,
  };
}

const server = await app.run();
const [sdkHandler] = server.listeners('request');
if (typeof sdkHandler === 'function') {
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    if (req.method === 'GET' && req.url) {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname === '/api/john-book/wait') {
          handleWaitRequest(u, req, res);
          return;
        }
        if (u.pathname.startsWith('/avatars/')) {
          handleAvatarRequest(u.pathname, res);
          return;
        }
      } catch {
        // fall through to sdkHandler
      }
    }
    sdkHandler(req, res);
  });
}

// Watch main.mjs on disk so syncing the plugin triggers a clean exit and immediate sidecar restart.
createSelfReloadWatcher(SELF_FILE_PATH, {
  intervalMs: SELF_WATCH_INTERVAL_MS,
  onChange: () => {
    for (const [convId, pool] of [...convWatchPools.entries()]) {
      closeWatchPool(convId, pool);
    }
    const forceExitTimer = setTimeout(() => {
      process.exit(0);
    }, 250);
    forceExitTimer.unref?.();
    try {
      server.closeIdleConnections?.();
      server.close(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      });
    } catch {
      process.exit(0);
    }
  },
});
