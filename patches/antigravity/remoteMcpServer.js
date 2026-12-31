"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");

const DEFAULT_ALLOWED_ORIGINS = [
  "https://chatgpt.com",
  "https://www.chatgpt.com",
  "https://chat.openai.com",
  "https://gemini.google.com",
];

const DEFAULT_GLOBAL_CLAUDE_MD = path.join(
  os.homedir(),
  ".gemini",
  "config",
  "plugins",
  "vida-global",
  "rules",
  "claude.md"
);

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_READ_BYTES = 128 * 1024;
const MAX_RECENT_CALLS = 50;
const MAX_SEARCH_RESULTS = 200;
const OAUTH_CODE_TTL_MS = 5 * 60 * 1000;
const OAUTH_TOKEN_TTL_SEC = 86400;

const TOOL_DEFINITIONS = [
  {
    name: "get_project_instructions",
    description:
      "Load AGENTS.md, CLAUDE.md, and global claude.md for the resolved project root once per session, tracked by SHA-256 hash.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File or directory path inside allowedRoots." },
      },
      required: ["path"],
    },
  },
  {
    name: "read_file",
    description: "Read a UTF-8 file inside allowedRoots.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path inside allowedRoots." },
        startLine: { type: "number", description: "Optional 1-based start line." },
        endLine: { type: "number", description: "Optional 1-based end line (inclusive)." },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Write or append a UTF-8 file inside allowedRoots (blocked in readOnly mode).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path inside allowedRoots." },
        content: { type: "string", description: "File content to write." },
        append: { type: "boolean", description: "Append instead of overwriting." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description: "Replace an exact substring in a file inside allowedRoots (blocked in readOnly mode).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path inside allowedRoots." },
        target: { type: "string", description: "Exact existing text to replace." },
        replacement: { type: "string", description: "Replacement text." },
      },
      required: ["path", "target", "replacement"],
    },
  },
  {
    name: "list_dir",
    description: "List directory entries inside allowedRoots.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path inside allowedRoots." },
      },
      required: ["path"],
    },
  },
  {
    name: "search_files",
    description: "Search text or regex inside files under a path in allowedRoots.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory or file path inside allowedRoots." },
        pattern: { type: "string", description: "Substring or regex pattern to match." },
        maxResults: { type: "number", description: "Max matching lines (default 50, max 200)." },
      },
      required: ["path", "pattern"],
    },
  },
  {
    name: "run_command",
    description: "Execute a shell command in a jailed cwd (blocked when readOnly is true or allowExec is false).",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run." },
        cwd: { type: "string", description: "Working directory inside allowedRoots." },
        timeoutMs: { type: "number", description: "Timeout in milliseconds (100 to 60000)." },
      },
      required: ["command"],
    },
  },
  {
    name: "list_threads",
    description: "List Antigravity agent threads via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Optional project filter." },
        running: { type: "boolean", description: "Only running threads." },
        includeArchived: { type: "boolean", description: "Include archived threads." },
        limit: { type: "number", description: "Max results." },
      },
    },
  },
  {
    name: "inspect_thread",
    description: "Inspect a single Antigravity agent thread via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Conversation ID or target name." },
      },
      required: ["target"],
    },
  },
  {
    name: "send_thread_message",
    description: "Send a cross-thread message via agy-agents (blocked in readOnly mode).",
    inputSchema: {
      type: "object",
      properties: {
        recipient: { type: "string", description: "Conversation ID or target name." },
        message: { type: "string", description: "Message body." },
        title: { type: "string", description: "Optional display title." },
        from: { type: "string", description: "Optional sender conversation ID." },
        raw: { type: "boolean", description: "Send raw body without header." },
      },
      required: ["recipient", "message"],
    },
  },
  {
    name: "list_stickers",
    description: "List available GIF stickers (IDs 0..26).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "render_sticker",
    description: "Return sticker metadata and Markdown embed for a valid sticker ID (0..26).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number", description: "Sticker ID (integer 0 to 26)." },
        caption: { type: "string", description: "Optional caption." },
      },
      required: ["id"],
    },
  },
];

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

function maskToken(token) {
  const s = String(token || "");
  if (!s) return "";
  if (s.length <= 10) return "*".repeat(s.length);
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function base64UrlSha256(input) {
  return crypto.createHash("sha256").update(String(input || ""), "utf8").digest("base64url");
}

function normalizeUrl(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  const parsed = new URL(s);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL must use http:// or https://");
  }
  return s;
}

function isAllowedCorsOrigin(origin) {
  if (!origin) return false;
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function applyCors(req, res, { allowAny = false } = {}) {
  const origin = req.headers.origin;
  if (allowAny) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (origin && isAllowedCorsOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Mcp-Session-Id, Last-Event-ID, Accept"
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readRawBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseFormOrJson(raw, contentType) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(raw);
    const out = {};
    for (const [k, v] of params.entries()) out[k] = v;
    return out;
  }
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function writeConfigFile(configPath, data) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const serialized = JSON.stringify(data, null, 2) + "\n";
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, serialized, { mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, configPath);
  fs.chmodSync(configPath, 0o600);
}

function defaultStickersManifestPath() {
  const repoManifest = path.resolve(__dirname, "..", "..", "stickers", "manifest.json");
  if (fs.existsSync(repoManifest)) return repoManifest;
  if (process.platform === "win32") {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localApp, "antigravity-patch", "stickers", "stickers.json");
  }
  return path.join(os.homedir(), ".local", "share", "antigravity-patch", "stickers", "stickers.json");
}

function defaultStickerDirs() {
  if (process.platform === "win32") {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return [
      path.join(localApp, "antigravity-patch", "stickers"),
      path.join(localApp, "agentic-patches", "stickers"),
      path.resolve(__dirname, "..", "..", "stickers"),
    ];
  }
  return [
    path.join(os.homedir(), ".local", "share", "antigravity-patch", "stickers"),
    path.join(os.homedir(), ".local", "share", "agentic-patches", "stickers"),
    path.resolve(__dirname, "..", "..", "stickers"),
  ];
}

function execFilePromise(bin, args, opts = {}) {
  return new Promise((resolve) => {
    let runBin = bin;
    let runArgs = Array.isArray(args) ? [...args] : [];
    const execOpts = {
      maxBuffer: opts.maxBuffer || 1024 * 1024,
      timeout: opts.timeout || 15000,
      cwd: opts.cwd,
      env: opts.env,
    };
    if (/\.mjs$/i.test(String(bin || ""))) {
      runBin = process.execPath;
      runArgs = [bin, ...runArgs];
    } else if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(String(bin || ""))) {
      resolve({
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "Direct execution required: cmd wrapper chaining is disabled to stay Defender-clean.",
      });
      return;
    }
    const child = execFile(
      runBin,
      runArgs,
      execOpts,
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            exitCode: typeof err.code === "number" ? err.code : 1,
            stdout: String(stdout || ""),
            stderr: String(stderr || err.message || ""),
          });
          return;
        }
        resolve({
          ok: true,
          exitCode: 0,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
        });
      }
    );
    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.write(String(opts.stdin));
      child.stdin.end();
    }
  });
}

function createRemoteMcpManager(options = {}) {
  const isWin = process.platform === "win32";
  const home = os.homedir();
  const winAppData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  const winLocalAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const configPath =
    options.configPath ||
    (isWin
      ? path.join(winAppData, "antigravity-patch", "remote-mcp.json")
      : path.join(home, ".config", "antigravity-patch", "remote-mcp.json"));
  const stickersManifestPath = options.stickersManifestPath || defaultStickersManifestPath();
  const stickerDirs = Array.isArray(options.stickerDirs) && options.stickerDirs.length > 0
    ? options.stickerDirs
    : defaultStickerDirs();
  const agyAgentsBin =
    options.agyAgentsBin ||
    (isWin
      ? (fs.existsSync(path.join(__dirname, "agy-agents.mjs"))
          ? path.join(__dirname, "agy-agents.mjs")
          : path.join(winLocalAppData, "antigravity-patch", "agy-agents.mjs"))
      : path.join(home, ".local", "bin", "agy-agents"));
  const defaultAllowedRoots = Array.isArray(options.defaultAllowedRoots) && options.defaultAllowedRoots.length > 0
    ? options.defaultAllowedRoots
    : [isWin ? path.join(process.env.USERPROFILE || home, "Documents") : path.join(home, "src")];
  const globalClaudeMdPath = options.globalClaudeMdPath || DEFAULT_GLOBAL_CLAUDE_MD;

  const config = {
    enabled: false,
    port: 3917,
    bindHost: "127.0.0.1",
    tunnelMode: "none",
    customPublicUrl: "",
    allowedRoots: [...defaultAllowedRoots],
    readOnly: false,
    allowExec: true,
    token: "",
  };

  function loadConfig() {
    let loaded = false;
    if (fs.existsSync(configPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (typeof parsed.enabled === "boolean") config.enabled = parsed.enabled;
        if (Number.isInteger(parsed.port) && parsed.port >= 0 && parsed.port <= 65535) {
          config.port = parsed.port;
        }
        if (["none", "cloudflared", "custom"].includes(parsed.tunnelMode)) {
          config.tunnelMode = parsed.tunnelMode;
        }
        if (typeof parsed.customPublicUrl === "string") {
          config.customPublicUrl = parsed.customPublicUrl.trim().replace(/\/+$/, "");
        }
        if (Array.isArray(parsed.allowedRoots) && parsed.allowedRoots.length > 0) {
          config.allowedRoots = parsed.allowedRoots.filter((r) => typeof r === "string" && r.trim());
        }
        if (typeof parsed.readOnly === "boolean") config.readOnly = parsed.readOnly;
        if (typeof parsed.allowExec === "boolean") config.allowExec = parsed.allowExec;
        if (typeof parsed.token === "string" && parsed.token.trim().length > 0) {
          config.token = parsed.token.trim();
        }
        loaded = true;
      } catch {
        loaded = false;
      }
    }
    if (!config.token) {
      config.token = generateToken();
      writeConfigFile(configPath, config);
    } else if (!loaded) {
      writeConfigFile(configPath, config);
    }
  }

  loadConfig();

  let server = null;
  let running = false;
  let boundPort = config.port;
  let tunnelProc = null;
  let tunnelRunning = false;
  let tunnelUrl = "";
  let tunnelError = "";
  let totalCalls = 0;
  const recentCalls = [];
  const sessions = new Map();
  const sseStreams = new Set();

  // OAuth 2.1 in-memory stores.
  const oauthClients = new Map();
  const oauthCodes = new Map();
  const oauthAccessTokens = new Map();
  const oauthRefreshTokens = new Map();

  function getActivePort() {
    return running ? boundPort : config.port;
  }

  function getLocalUrl() {
    return `http://${config.bindHost}:${getActivePort()}`;
  }

  function getPublicUrl(req) {
    if (tunnelUrl) return tunnelUrl;
    if (config.tunnelMode === "custom" && config.customPublicUrl) return config.customPublicUrl;
    if (req && req.headers && req.headers.host) {
      const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
      return `${proto}://${req.headers.host}`;
    }
    return getLocalUrl();
  }

  function getLoadedProjectsList() {
    const unique = new Set();
    for (const s of sessions.values()) {
      for (const root of s.loadedProjects.keys()) {
        unique.add(root);
      }
    }
    return Array.from(unique);
  }

  function getState() {
    const activePort = getActivePort();
    const localUrl = `http://${config.bindHost}:${activePort}`;
    const publicUrl = tunnelUrl || (config.tunnelMode === "custom" && config.customPublicUrl) || localUrl;
    return {
      enabled: config.enabled,
      running,
      port: activePort,
      bindHost: config.bindHost,
      localUrl,
      mcpPath: "/mcp",
      publicUrl,
      tunnelMode: config.tunnelMode,
      tunnelRunning,
      tunnelUrl,
      tunnelError,
      tokenMasked: maskToken(config.token),
      hasToken: Boolean(config.token),
      allowedRoots: [...config.allowedRoots],
      readOnly: config.readOnly,
      allowExec: config.allowExec,
      activeSessions: sessions.size,
      totalCalls,
      loadedProjects: getLoadedProjectsList(),
      recentCalls: recentCalls.slice(-MAX_RECENT_CALLS),
    };
  }

  function getFullToken() {
    const publicUrl = getPublicUrl();
    const mcpUrl = `${publicUrl}/mcp`;
    return {
      token: config.token,
      mcpUrl,
      chatgptUrl: mcpUrl,
      geminiUrl: mcpUrl,
      oauthMetadataUrl: `${publicUrl}/.well-known/oauth-protected-resource`,
    };
  }

  function updateConfig(patch = {}) {
    if (typeof patch.enabled === "boolean") config.enabled = patch.enabled;
    if (patch.port !== undefined) {
      const p = Number(patch.port);
      if (!Number.isInteger(p) || p < 0 || p > 65535) {
        throw new Error("port must be an integer between 0 and 65535");
      }
      config.port = p;
      if (!running) boundPort = p;
    }
    if (patch.tunnelMode !== undefined) {
      if (!["none", "cloudflared", "custom"].includes(patch.tunnelMode)) {
        throw new Error("tunnelMode must be 'none', 'cloudflared', or 'custom'");
      }
      config.tunnelMode = patch.tunnelMode;
    }
    if (patch.customPublicUrl !== undefined) {
      config.customPublicUrl = patch.customPublicUrl ? normalizeUrl(patch.customPublicUrl) : "";
    }
    if (patch.allowedRoots !== undefined) {
      if (!Array.isArray(patch.allowedRoots) || patch.allowedRoots.length === 0) {
        throw new Error("allowedRoots must be a non-empty array of directory paths");
      }
      config.allowedRoots = patch.allowedRoots.map((r) => {
        if (typeof r !== "string" || !r.trim()) {
          throw new Error("allowedRoots entries must be non-empty strings");
        }
        return path.resolve(r.trim());
      });
    }
    if (typeof patch.readOnly === "boolean") config.readOnly = patch.readOnly;
    if (typeof patch.allowExec === "boolean") config.allowExec = patch.allowExec;
    writeConfigFile(configPath, config);
    return getState();
  }

  function rotateToken() {
    config.token = generateToken();
    oauthCodes.clear();
    oauthAccessTokens.clear();
    oauthRefreshTokens.clear();
    writeConfigFile(configPath, config);
    return getState();
  }

  function getCanonicalRoots() {
    return config.allowedRoots.map((root) => {
      const resolved = path.resolve(root);
      try {
        return fs.realpathSync(resolved);
      } catch {
        return resolved;
      }
    });
  }

  function isInsideRoot(targetPath, rootPath) {
    const t = process.platform === "win32" ? String(targetPath || "").toLowerCase() : String(targetPath || "");
    const r = process.platform === "win32" ? String(rootPath || "").toLowerCase() : String(rootPath || "");
    const rel = path.relative(r, t);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }

  function resolveJailedPath(inputPath, { mustExist = false } = {}) {
    if (typeof inputPath !== "string" || inputPath.length === 0) {
      throw new Error("path must be a non-empty string");
    }
    if (inputPath.includes("\0")) {
      throw new Error("path contains null byte");
    }
    const roots = getCanonicalRoots();
    const base = path.isAbsolute(inputPath)
      ? path.resolve(inputPath)
      : path.resolve(roots[0], inputPath);

    let canonical;
    if (fs.existsSync(base)) {
      canonical = fs.realpathSync(base);
    } else {
      // Walk up to the nearest existing ancestor and realpath it so symlinks
      // cannot escape allowedRoots even when creating new files or probing
      // non-existent paths outside the jail.
      let current = base;
      const tail = [];
      while (!fs.existsSync(current)) {
        const parent = path.dirname(current);
        if (parent === current) break;
        tail.unshift(path.basename(current));
        current = parent;
      }
      const existingReal = fs.existsSync(current) ? fs.realpathSync(current) : current;
      canonical = path.resolve(existingReal, ...tail);
    }

    const matchedRoot = roots.find((root) => isInsideRoot(canonical, root));
    if (!matchedRoot) {
      throw new Error(`Path escapes allowedRoots: ${inputPath}`);
    }
    if (mustExist && !fs.existsSync(canonical)) {
      throw new Error(`Path does not exist: ${inputPath}`);
    }
    return { resolvedPath: canonical, allowedRoot: matchedRoot };
  }

  function findProjectRoot(startPath, allowedRoot) {
    let dir = startPath;
    try {
      const st = fs.statSync(startPath);
      if (!st.isDirectory()) dir = path.dirname(startPath);
    } catch {
      dir = path.dirname(startPath);
    }

    while (isInsideRoot(dir, allowedRoot)) {
      for (const marker of [".git", "AGENTS.md", "CLAUDE.md", "package.json"]) {
        if (fs.existsSync(path.join(dir, marker))) {
          return dir;
        }
      }
      if (dir === allowedRoot) break;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return allowedRoot;
  }

  function readProjectInstructionsBundle(projectRoot) {
    const candidates = [
      { label: "AGENTS.md", filePath: path.join(projectRoot, "AGENTS.md") },
      { label: "CLAUDE.md", filePath: path.join(projectRoot, "CLAUDE.md") },
    ];
    if (globalClaudeMdPath) {
      candidates.push({ label: "global/claude.md", filePath: globalClaudeMdPath });
    }
    const files = [];
    const chunks = [];
    const hasher = crypto.createHash("sha256");
    for (const c of candidates) {
      try {
        if (fs.existsSync(c.filePath) && fs.statSync(c.filePath).isFile()) {
          const content = fs.readFileSync(c.filePath, "utf8");
          files.push(c.filePath);
          chunks.push(`# [${c.label}] ${c.filePath}\n\n${content}`);
          hasher.update(`${c.label}\0${c.filePath}\0${content}\0`);
        }
      } catch {
        // Ignore unreadable instruction files.
      }
    }
    return {
      projectRoot,
      files,
      hash: hasher.digest("hex"),
      instructions: chunks.join("\n\n---\n\n"),
    };
  }

  function getOrCreateSession(sessionId) {
    const id = sessionId || crypto.randomUUID();
    let sess = sessions.get(id);
    if (!sess) {
      sess = {
        id,
        createdAt: Date.now(),
        loadedProjects: new Map(),
        hintedProjects: new Set(),
      };
      sessions.set(id, sess);
    }
    return sess;
  }

  function getProjectHintForWorkspaceTool(session, targetPath, allowedRoot) {
    const projectRoot = findProjectRoot(targetPath, allowedRoot);
    if (session.hintedProjects.has(projectRoot) || session.loadedProjects.has(projectRoot)) {
      return null;
    }
    const bundle = readProjectInstructionsBundle(projectRoot);
    if (bundle.files.length === 0) return null;
    session.hintedProjects.add(projectRoot);
    return {
      projectRoot,
      hash: bundle.hash,
      files: bundle.files,
      hint: "Call get_project_instructions to load project rules.",
    };
  }

  function loadStickersManifest() {
    if (!fs.existsSync(stickersManifestPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(stickersManifestPath, "utf8"));
    const map = parsed && typeof parsed.stickers === "object" ? parsed.stickers : parsed;
    const out = {};
    for (const [key, entry] of Object.entries(map || {})) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(key)) continue;
      const id = Number(key);
      if (id < 0 || id > 26) continue;
      if (!entry || typeof entry !== "object" || typeof entry.gif !== "string") continue;
      const base = path.basename(entry.gif);
      if (base !== entry.gif || !base.endsWith(".gif")) continue;
      out[id] = {
        id,
        emoji: entry.emoji || "",
        gif: base,
        url: entry.url || "",
        sha256: entry.sha256 || "",
      };
    }
    return out;
  }

  function resolveStickerFilePath(gifBasename) {
    if (path.basename(gifBasename) !== gifBasename || !gifBasename.endsWith(".gif")) {
      return null;
    }
    for (const dir of stickerDirs) {
      if (!fs.existsSync(dir)) continue;
      let realDir;
      try {
        realDir = fs.realpathSync(dir);
      } catch {
        continue;
      }
      const candidate = path.join(realDir, gifBasename);
      if (!fs.existsSync(candidate)) continue;
      let realCandidate;
      try {
        realCandidate = fs.realpathSync(candidate);
      } catch {
        continue;
      }
      if (!isInsideRoot(realCandidate, realDir)) continue;
      if (fs.statSync(realCandidate).isFile()) return realCandidate;
    }
    return null;
  }

  function isValidBearerToken(token) {
    if (!token) return false;
    if (timingSafeEquals(token, config.token)) return true;
    const entry = oauthAccessTokens.get(token);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      oauthAccessTokens.delete(token);
      return false;
    }
    return true;
  }

  function extractAuthToken(req, parsedUrl) {
    const auth = String(req.headers.authorization || "");
    if (auth.toLowerCase().startsWith("bearer ")) {
      return auth.slice(7).trim();
    }
    const qToken = parsedUrl.searchParams.get("token");
    return qToken ? qToken.trim() : "";
  }

  function recordCall(tool, sessionId, ok, durationMs, summary) {
    totalCalls += 1;
    recentCalls.push({
      ts: new Date().toISOString(),
      tool,
      sessionId,
      ok,
      durationMs,
      summary: String(summary || "").slice(0, 160),
    });
    if (recentCalls.length > MAX_RECENT_CALLS) {
      recentCalls.splice(0, recentCalls.length - MAX_RECENT_CALLS);
    }
  }

  function collectFilesRecursive(rootPath, out, limit = 5000) {
    if (out.length >= limit) return;
    const st = fs.statSync(rootPath);
    if (st.isFile()) {
      out.push(rootPath);
      return;
    }
    if (!st.isDirectory()) return;
    const entries = fs.readdirSync(rootPath, { withFileTypes: true });
    for (const ent of entries) {
      if (out.length >= limit) return;
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      const full = path.join(rootPath, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        collectFilesRecursive(full, out, limit);
      } else if (ent.isFile()) {
        out.push(full);
      }
    }
  }

  async function runTool(name, args, session, req) {
    switch (name) {
      case "get_project_instructions": {
        const { resolvedPath, allowedRoot } = resolveJailedPath(args.path, { mustExist: false });
        const projectRoot = findProjectRoot(resolvedPath, allowedRoot);
        const bundle = readProjectInstructionsBundle(projectRoot);
        const prev = session.loadedProjects.get(projectRoot);
        if (prev && prev.hash === bundle.hash) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({ alreadyLoaded: true, projectRoot, hash: bundle.hash }),
              },
            ],
          };
        }
        session.loadedProjects.set(projectRoot, {
          hash: bundle.hash,
          loadedAt: Date.now(),
          files: bundle.files,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                alreadyLoaded: false,
                projectRoot,
                hash: bundle.hash,
                files: bundle.files,
                instructions: bundle.instructions,
              }),
            },
          ],
        };
      }

      case "read_file": {
        const { resolvedPath, allowedRoot } = resolveJailedPath(args.path, { mustExist: true });
        const hint = getProjectHintForWorkspaceTool(session, resolvedPath, allowedRoot);
        let text = fs.readFileSync(resolvedPath, "utf8");
        if (args.startLine !== undefined || args.endLine !== undefined) {
          const lines = text.split(/\r?\n/);
          const start = Math.max(1, Number(args.startLine) || 1);
          const end = Math.min(lines.length, Number(args.endLine) || lines.length);
          text = lines.slice(start - 1, end).join("\n");
        }
        let truncated = false;
        if (Buffer.byteLength(text, "utf8") > MAX_READ_BYTES) {
          text = text.slice(0, MAX_READ_BYTES);
          truncated = true;
        }
        const payload = { path: resolvedPath, truncated, content: text };
        if (hint) payload.projectInstructionsLoaded = hint;
        return { content: [{ type: "text", text: JSON.stringify(payload) }] };
      }

      case "write_file": {
        if (config.readOnly) {
          throw new Error("Server is in readOnly mode: write_file is disabled");
        }
        const { resolvedPath, allowedRoot } = resolveJailedPath(args.path, { mustExist: false });
        const hint = getProjectHintForWorkspaceTool(session, resolvedPath, allowedRoot);
        fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
        const content = String(args.content ?? "");
        if (args.append) {
          fs.appendFileSync(resolvedPath, content, "utf8");
        } else {
          fs.writeFileSync(resolvedPath, content, "utf8");
        }
        const payload = { ok: true, path: resolvedPath, bytes: Buffer.byteLength(content, "utf8") };
        if (hint) payload.projectInstructionsLoaded = hint;
        return { content: [{ type: "text", text: JSON.stringify(payload) }] };
      }

      case "edit_file": {
        if (config.readOnly) {
          throw new Error("Server is in readOnly mode: edit_file is disabled");
        }
        const { resolvedPath, allowedRoot } = resolveJailedPath(args.path, { mustExist: true });
        const hint = getProjectHintForWorkspaceTool(session, resolvedPath, allowedRoot);
        const target = String(args.target ?? "");
        const replacement = String(args.replacement ?? "");
        if (!target) throw new Error("target must be a non-empty string");
        const existing = fs.readFileSync(resolvedPath, "utf8");
        if (!existing.includes(target)) {
          throw new Error(`target text not found in ${resolvedPath}`);
        }
        const updated = existing.replace(target, replacement);
        fs.writeFileSync(resolvedPath, updated, "utf8");
        const payload = { ok: true, path: resolvedPath, replaced: true };
        if (hint) payload.projectInstructionsLoaded = hint;
        return { content: [{ type: "text", text: JSON.stringify(payload) }] };
      }

      case "list_dir": {
        const { resolvedPath, allowedRoot } = resolveJailedPath(args.path, { mustExist: true });
        const hint = getProjectHintForWorkspaceTool(session, resolvedPath, allowedRoot);
        const entries = fs.readdirSync(resolvedPath, { withFileTypes: true }).map((ent) => {
          let size = 0;
          if (ent.isFile()) {
            try {
              size = fs.statSync(path.join(resolvedPath, ent.name)).size;
            } catch {
              size = 0;
            }
          }
          return {
            name: ent.name,
            type: ent.isDirectory() ? "dir" : ent.isSymbolicLink() ? "symlink" : "file",
            size,
          };
        });
        const payload = { path: resolvedPath, entries };
        if (hint) payload.projectInstructionsLoaded = hint;
        return { content: [{ type: "text", text: JSON.stringify(payload) }] };
      }

      case "search_files": {
        const { resolvedPath, allowedRoot } = resolveJailedPath(args.path, { mustExist: true });
        const hint = getProjectHintForWorkspaceTool(session, resolvedPath, allowedRoot);
        const pattern = String(args.pattern ?? "");
        if (!pattern) throw new Error("pattern must be non-empty");
        const maxResults = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Number(args.maxResults) || 50));
        let matcher;
        try {
          matcher = new RegExp(pattern);
        } catch {
          matcher = null;
        }
        const files = [];
        collectFilesRecursive(resolvedPath, files);
        const matches = [];
        for (const file of files) {
          if (matches.length >= maxResults) break;
          let text;
          try {
            const st = fs.statSync(file);
            if (st.size > 1024 * 1024) continue;
            text = fs.readFileSync(file, "utf8");
          } catch {
            continue;
          }
          if (text.includes("\0")) continue;
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i];
            const hit = matcher ? matcher.test(line) : line.includes(pattern);
            if (hit) {
              matches.push({ file, line: i + 1, text: line.slice(0, 300) });
              if (matches.length >= maxResults) break;
            }
          }
        }
        const payload = { path: resolvedPath, pattern, matches };
        if (hint) payload.projectInstructionsLoaded = hint;
        return { content: [{ type: "text", text: JSON.stringify(payload) }] };
      }

      case "run_command": {
        if (config.readOnly) {
          throw new Error("Server is in readOnly mode: run_command is disabled");
        }
        if (!config.allowExec) {
          throw new Error("Command execution is disabled (allowExec=false)");
        }
        const command = String(args.command || "").trim();
        if (!command) throw new Error("command must be a non-empty string");
        const cwdInput = args.cwd || config.allowedRoots[0];
        const { resolvedPath: cwd, allowedRoot } = resolveJailedPath(cwdInput, { mustExist: true });
        const hint = getProjectHintForWorkspaceTool(session, cwd, allowedRoot);
        const timeoutMs = Math.min(60000, Math.max(100, Number(args.timeoutMs) || 15000));
        const res =
          process.platform === "win32"
            ? await execFilePromise("powershell.exe", ["-NoProfile", "-Command", command], { cwd, timeout: timeoutMs })
            : await execFilePromise("/bin/bash", ["-lc", command], { cwd, timeout: timeoutMs });
        const payload = {
          cwd,
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr,
        };
        if (hint) payload.projectInstructionsLoaded = hint;
        return {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          isError: !res.ok,
        };
      }

      case "list_threads": {
        const cliArgs = ["list", "--json"];
        if (args.running) cliArgs.push("--running");
        if (args.includeArchived) cliArgs.push("--include-archived");
        if (args.project) cliArgs.push("--project", String(args.project));
        if (args.limit !== undefined) cliArgs.push("--limit", String(Number(args.limit) || 50));
        const res = await execFilePromise(agyAgentsBin, cliArgs);
        if (!res.ok) {
          throw new Error(res.stderr || res.stdout || "agy-agents list failed");
        }
        return { content: [{ type: "text", text: res.stdout.trim() || "[]" }] };
      }

      case "inspect_thread": {
        const target = String(args.target || "").trim();
        if (!target) throw new Error("target is required");
        const res = await execFilePromise(agyAgentsBin, ["get", target, "--json"]);
        if (!res.ok) {
          throw new Error(res.stderr || res.stdout || "agy-agents get failed");
        }
        return { content: [{ type: "text", text: res.stdout.trim() || "{}" }] };
      }

      case "send_thread_message": {
        if (config.readOnly) {
          throw new Error("Server is in readOnly mode: send_thread_message is disabled");
        }
        const recipient = String(args.recipient || "").trim();
        const message = String(args.message || "");
        if (!recipient) throw new Error("recipient is required");
        if (!message.trim()) throw new Error("message cannot be empty");
        const cliArgs = ["send", recipient, "--json", "--stdin"];
        if (args.from) cliArgs.push("--from", String(args.from));
        if (args.title) cliArgs.push("--title", String(args.title));
        if (args.raw) cliArgs.push("--raw");
        const res = await execFilePromise(agyAgentsBin, cliArgs, { stdin: message });
        if (!res.ok) {
          throw new Error(res.stderr || res.stdout || "agy-agents send failed");
        }
        return { content: [{ type: "text", text: res.stdout.trim() || JSON.stringify({ ok: true }) }] };
      }

      case "list_stickers": {
        const manifest = loadStickersManifest();
        const publicUrl = getPublicUrl(req);
        const stickers = Object.values(manifest)
          .sort((a, b) => a.id - b.id)
          .map((s) => ({
            id: s.id,
            emoji: s.emoji,
            gif: s.gif,
            url: `${publicUrl}/stickers/${s.id}.gif`,
            available: Boolean(resolveStickerFilePath(s.gif)),
          }));
        return { content: [{ type: "text", text: JSON.stringify({ count: stickers.length, stickers }) }] };
      }

      case "render_sticker": {
        const rawId = args.id;
        if (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId < 0 || rawId > 26) {
          throw new Error("id must be an integer between 0 and 26");
        }
        const manifest = loadStickersManifest();
        const entry = manifest[rawId];
        if (!entry) {
          throw new Error(`Sticker ${rawId} not found in manifest`);
        }
        const publicUrl = getPublicUrl(req);
        const url = `${publicUrl}/stickers/${rawId}.gif`;
        const caption = args.caption ? String(args.caption) : "";
        const markdown = caption
          ? `![sticker](${url}) [sticker:${rawId}] ${caption}`
          : `![sticker](${url}) [sticker:${rawId}]`;
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                id: rawId,
                emoji: entry.emoji,
                gif: entry.gif,
                url,
                token: `[sticker:${rawId}]`,
                caption,
                markdown,
              }),
            },
            { type: "text", text: markdown },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  async function handleMcpPost(req, res) {
    let raw;
    try {
      raw = await readRawBody(req);
    } catch (err) {
      return sendJson(res, 413, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: err.message },
      });
    }

    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return sendJson(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
    }

    const { id, method, params } = msg || {};
    const incomingSessionId = req.headers["mcp-session-id"]
      ? String(req.headers["mcp-session-id"]).trim()
      : "";

    if (method === "initialize") {
      const session = getOrCreateSession(incomingSessionId || undefined);
      return sendJson(
        res,
        200,
        {
          jsonrpc: "2.0",
          id: id ?? null,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "agentic-remote-mcp", version: "1.0.0" },
          },
        },
        { "Mcp-Session-Id": session.id }
      );
    }

    if (method === "notifications/initialized" || (id === undefined && typeof method === "string" && method.startsWith("notifications/"))) {
      res.writeHead(202, incomingSessionId ? { "Mcp-Session-Id": incomingSessionId } : {});
      res.end();
      return;
    }

    const session = getOrCreateSession(incomingSessionId || "default");
    const headers = { "Mcp-Session-Id": session.id };

    if (method === "ping") {
      return sendJson(res, 200, { jsonrpc: "2.0", id: id ?? null, result: {} }, headers);
    }

    if (method === "tools/list") {
      return sendJson(
        res,
        200,
        { jsonrpc: "2.0", id: id ?? null, result: { tools: TOOL_DEFINITIONS } },
        headers
      );
    }

    if (method === "tools/call") {
      const toolName = String(params?.name || "");
      const toolArgs = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      const started = Date.now();
      try {
        const result = await runTool(toolName, toolArgs, session, req);
        recordCall(toolName, session.id, !result.isError, Date.now() - started, "ok");
        return sendJson(res, 200, { jsonrpc: "2.0", id: id ?? null, result }, headers);
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        recordCall(toolName, session.id, false, Date.now() - started, message);
        return sendJson(
          res,
          200,
          {
            jsonrpc: "2.0",
            id: id ?? null,
            result: {
              isError: true,
              content: [{ type: "text", text: message }],
            },
          },
          headers
        );
      }
    }

    return sendJson(
      res,
      200,
      {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      headers
    );
  }

  function handleMcpSse(req, res) {
    const incomingSessionId = req.headers["mcp-session-id"]
      ? String(req.headers["mcp-session-id"]).trim()
      : "";
    const session = getOrCreateSession(incomingSessionId || undefined);
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Mcp-Session-Id": session.id,
    });
    res.write(": connected\n\n");
    sseStreams.add(res);
    const keepalive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepalive);
      }
    }, 25000);
    req.on("close", () => {
      clearInterval(keepalive);
      sseStreams.delete(res);
    });
  }

  function handleMcpDelete(req, res) {
    const sessionId = req.headers["mcp-session-id"]
      ? String(req.headers["mcp-session-id"]).trim()
      : "";
    const deleted = sessionId ? sessions.delete(sessionId) : false;
    return sendJson(res, 200, { ok: true, closed: deleted });
  }

  function handleStickerGet(res, pathname) {
    const m = /^\/stickers\/(0|[1-9][0-9]?)\.gif$/.exec(pathname);
    if (!m) {
      return sendJson(res, 400, { error: "invalid_sticker_id" });
    }
    const id = Number(m[1]);
    if (id < 0 || id > 26) {
      return sendJson(res, 404, { error: "sticker_not_found" });
    }
    const manifest = loadStickersManifest();
    const entry = manifest[id];
    if (!entry) {
      return sendJson(res, 404, { error: "sticker_not_found" });
    }
    const filePath = resolveStickerFilePath(entry.gif);
    if (!filePath) {
      return sendJson(res, 404, { error: "sticker_file_missing" });
    }
    const data = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": "image/gif",
      "Content-Length": data.length,
      "Cache-Control": "public, max-age=86400",
    });
    res.end(data);
  }

  function renderAuthorizeForm(params, errorMessage = "") {
    const errHtml = errorMessage
      ? `<p style="color:#b91c1c;font-weight:600">${escapeHtml(errorMessage)}</p>`
      : "";
    return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Authorize Remote MCP</title></head>
<body style="font-family:sans-serif;max-width:480px;margin:40px auto;padding:16px">
  <h2>Authorize Remote MCP Client</h2>
  ${errHtml}
  <p>Client: <strong>${escapeHtml(params.client_id || "unknown")}</strong></p>
  <p>Redirect: <code>${escapeHtml(params.redirect_uri || "")}</code></p>
  <form method="POST" action="/oauth/authorize">
    <input type="hidden" name="client_id" value="${escapeHtml(params.client_id || "")}">
    <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirect_uri || "")}">
    <input type="hidden" name="state" value="${escapeHtml(params.state || "")}">
    <input type="hidden" name="scope" value="${escapeHtml(params.scope || "mcp")}">
    <input type="hidden" name="code_challenge" value="${escapeHtml(params.code_challenge || "")}">
    <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.code_challenge_method || "")}">
    <label for="owner_token">Owner Secret Token:</label><br>
    <input id="owner_token" name="owner_token" type="password" required style="width:100%;padding:8px;margin:8px 0">
    <button type="submit" style="padding:8px 16px">Approve</button>
  </form>
</body>
</html>`;
  }

  async function handleHttpRequest(req, res) {
    const rawUrl = req.url || "/";
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl, getLocalUrl());
    } catch {
      return sendJson(res, 400, { error: "bad_request" });
    }
    const pathname = parsedUrl.pathname;
    const method = (req.method || "GET").toUpperCase();

    const isStickerRoute = pathname.startsWith("/stickers/");
    applyCors(req, res, { allowAny: isStickerRoute });

    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const baseUrl = getPublicUrl(req);

    // Public sticker GIF route (for <img> embeds in chatgpt.com/gemini.google.com).
    if (isStickerRoute) {
      if (method !== "GET") {
        return sendJson(res, 405, { error: "method_not_allowed" });
      }
      return handleStickerGet(res, pathname);
    }

    // OAuth 2.1 discovery metadata.
    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-protected-resource" ||
        pathname === "/.well-known/oauth-protected-resource/mcp")
    ) {
      return sendJson(res, 200, {
        resource: `${baseUrl}/mcp`,
        authorization_servers: [baseUrl],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
      });
    }

    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-authorization-server" ||
        pathname === "/.well-known/openid-configuration")
    ) {
      return sendJson(res, 200, {
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/oauth/authorize`,
        token_endpoint: `${baseUrl}/oauth/token`,
        registration_endpoint: `${baseUrl}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      });
    }

    // Dynamic client registration (RFC 7591).
    if (method === "POST" && pathname === "/oauth/register") {
      try {
        const raw = await readRawBody(req);
        const body = raw.trim() ? JSON.parse(raw) : {};
        const clientId = `mcp_${crypto.randomBytes(12).toString("hex")}`;
        const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
        const record = {
          client_id: clientId,
          client_id_issued_at: Math.floor(Date.now() / 1000),
          client_name: String(body.client_name || "Remote MCP Client"),
          redirect_uris: redirectUris,
          grant_types: Array.isArray(body.grant_types) ? body.grant_types : ["authorization_code"],
          response_types: Array.isArray(body.response_types) ? body.response_types : ["code"],
          token_endpoint_auth_method: String(body.token_endpoint_auth_method || "none"),
        };
        oauthClients.set(clientId, record);
        return sendJson(res, 201, record);
      } catch (err) {
        return sendJson(res, 400, { error: "invalid_client_metadata", error_description: err.message });
      }
    }

    // OAuth authorize (GET form / POST approval with owner token).
    if (pathname === "/oauth/authorize") {
      if (method === "GET") {
        const params = {
          client_id: parsedUrl.searchParams.get("client_id") || "",
          redirect_uri: parsedUrl.searchParams.get("redirect_uri") || "",
          state: parsedUrl.searchParams.get("state") || "",
          scope: parsedUrl.searchParams.get("scope") || "mcp",
          code_challenge: parsedUrl.searchParams.get("code_challenge") || "",
          code_challenge_method: parsedUrl.searchParams.get("code_challenge_method") || "",
        };
        const html = renderAuthorizeForm(params);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": Buffer.byteLength(html),
        });
        res.end(html);
        return;
      }

      if (method === "POST") {
        let body;
        try {
          const raw = await readRawBody(req);
          body = parseFormOrJson(raw, req.headers["content-type"]);
        } catch (err) {
          return sendJson(res, 400, { error: "invalid_request", error_description: err.message });
        }

        const ownerToken = String(body.owner_token || "").trim();
        if (!timingSafeEquals(ownerToken, config.token)) {
          if (String(req.headers.accept || "").includes("application/json")) {
            return sendJson(res, 403, { error: "access_denied", error_description: "Invalid owner token" });
          }
          const html = renderAuthorizeForm(body, "Invalid owner token.");
          res.writeHead(403, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": Buffer.byteLength(html),
          });
          res.end(html);
          return;
        }

        const redirectUri = String(body.redirect_uri || "").trim();
        const codeChallenge = String(body.code_challenge || "").trim();
        const codeChallengeMethod = String(body.code_challenge_method || "").trim();
        const clientId = String(body.client_id || "").trim();
        const state = String(body.state || "");
        const scope = String(body.scope || "mcp");

        if (!redirectUri) {
          return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri required" });
        }
        let parsedRedirect;
        try {
          parsedRedirect = new URL(redirectUri);
        } catch {
          return sendJson(res, 400, { error: "invalid_request", error_description: "Invalid redirect_uri" });
        }
        if (parsedRedirect.protocol !== "https:" && parsedRedirect.protocol !== "http:") {
          return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri must be http/https" });
        }
        const registered = oauthClients.get(clientId);
        if (registered && registered.redirect_uris.length > 0 && !registered.redirect_uris.includes(redirectUri)) {
          return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri not registered" });
        }
        if (!codeChallenge || codeChallengeMethod !== "S256") {
          return sendJson(res, 400, { error: "invalid_request", error_description: "PKCE S256 required" });
        }

        const code = crypto.randomBytes(24).toString("hex");
        oauthCodes.set(code, {
          clientId,
          redirectUri,
          codeChallenge,
          scope,
          expiresAt: Date.now() + OAUTH_CODE_TTL_MS,
        });

        parsedRedirect.searchParams.set("code", code);
        if (state) parsedRedirect.searchParams.set("state", state);
        if (String(req.headers.accept || "").includes("application/json")) {
          return sendJson(res, 200, {
            code,
            state,
            redirect_uri: parsedRedirect.toString(),
          });
        }
        res.writeHead(302, { Location: parsedRedirect.toString() });
        res.end();
        return;
      }

      return sendJson(res, 405, { error: "method_not_allowed" });
    }

    // OAuth token endpoint (PKCE S256 + refresh_token).
    if (method === "POST" && pathname === "/oauth/token") {
      let body;
      try {
        const raw = await readRawBody(req);
        body = parseFormOrJson(raw, req.headers["content-type"]);
      } catch (err) {
        return sendJson(res, 400, { error: "invalid_request", error_description: err.message });
      }

      const grantType = String(body.grant_type || "");
      if (grantType === "authorization_code") {
        const code = String(body.code || "");
        const verifier = String(body.code_verifier || "");
        const redirectUri = String(body.redirect_uri || "");
        const clientId = String(body.client_id || "");

        const entry = oauthCodes.get(code);
        oauthCodes.delete(code);
        if (!entry || Date.now() > entry.expiresAt) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid or expired code" });
        }
        if (entry.clientId && clientId && entry.clientId !== clientId) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "client_id mismatch" });
        }
        if (entry.redirectUri !== redirectUri) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "redirect_uri mismatch" });
        }
        if (!verifier) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "code_verifier required" });
        }
        const computed = base64UrlSha256(verifier);
        if (!timingSafeEquals(computed, entry.codeChallenge)) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
        }

        const accessToken = generateToken();
        const refreshToken = generateToken();
        oauthAccessTokens.set(accessToken, {
          clientId: entry.clientId,
          scope: entry.scope,
          expiresAt: Date.now() + OAUTH_TOKEN_TTL_SEC * 1000,
        });
        oauthRefreshTokens.set(refreshToken, {
          clientId: entry.clientId,
          scope: entry.scope,
        });
        return sendJson(res, 200, {
          access_token: accessToken,
          token_type: "Bearer",
          expires_in: OAUTH_TOKEN_TTL_SEC,
          refresh_token: refreshToken,
          scope: entry.scope,
        });
      }

      if (grantType === "refresh_token") {
        const oldRefresh = String(body.refresh_token || "");
        const entry = oauthRefreshTokens.get(oldRefresh);
        if (!entry) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid refresh_token" });
        }
        oauthRefreshTokens.delete(oldRefresh);
        const accessToken = generateToken();
        const refreshToken = generateToken();
        oauthAccessTokens.set(accessToken, {
          clientId: entry.clientId,
          scope: entry.scope,
          expiresAt: Date.now() + OAUTH_TOKEN_TTL_SEC * 1000,
        });
        oauthRefreshTokens.set(refreshToken, {
          clientId: entry.clientId,
          scope: entry.scope,
        });
        return sendJson(res, 200, {
          access_token: accessToken,
          token_type: "Bearer",
          expires_in: OAUTH_TOKEN_TTL_SEC,
          refresh_token: refreshToken,
          scope: entry.scope,
        });
      }

      return sendJson(res, 400, { error: "unsupported_grant_type" });
    }

    // Streamable HTTP MCP endpoint (fail closed 401 without valid token).
    if (pathname === "/mcp") {
      const token = extractAuthToken(req, parsedUrl);
      if (!isValidBearerToken(token)) {
        return sendJson(
          res,
          401,
          { error: "unauthorized", message: "Valid Bearer token required" },
          {
            "WWW-Authenticate": `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
          }
        );
      }
      if (method === "POST") return handleMcpPost(req, res);
      if (method === "GET") return handleMcpSse(req, res);
      if (method === "DELETE") return handleMcpDelete(req, res);
      return sendJson(res, 405, { error: "method_not_allowed" });
    }

    return sendJson(res, 404, { error: "not_found" });
  }

  function stopTunnel() {
    if (tunnelProc) {
      try {
        tunnelProc.kill("SIGTERM");
      } catch {
        // Ignore already-exited process.
      }
      tunnelProc = null;
    }
    tunnelRunning = false;
    tunnelUrl = "";
    tunnelError = "";
    return getState();
  }

  async function startTunnel(mode) {
    const targetMode = mode !== undefined ? mode : config.tunnelMode;
    if (!["none", "cloudflared", "custom"].includes(targetMode)) {
      throw new Error("tunnelMode must be 'none', 'cloudflared', or 'custom'");
    }
    config.tunnelMode = targetMode;
    writeConfigFile(configPath, config);

    stopTunnel();

    if (targetMode === "none") {
      return getState();
    }

    if (targetMode === "custom") {
      if (!config.customPublicUrl) {
        tunnelError = "customPublicUrl is not set";
        tunnelRunning = false;
        tunnelUrl = "";
      } else {
        tunnelUrl = config.customPublicUrl;
        tunnelRunning = true;
        tunnelError = "";
      }
      return getState();
    }

    const activePort = getActivePort();
    const localTarget = `http://${config.bindHost}:${activePort}`;

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      let child;
      try {
        child = spawn("cloudflared", ["tunnel", "--url", localTarget], {
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (err) {
        tunnelError = err && err.message ? err.message : String(err);
        tunnelRunning = false;
        done();
        return;
      }

      tunnelProc = child;
      const timer = setTimeout(done, 15000);
      timer.unref?.();

      const onData = (chunk) => {
        const text = String(chunk || "");
        const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
        if (m) {
          tunnelUrl = m[0];
          tunnelRunning = true;
          tunnelError = "";
          clearTimeout(timer);
          done();
        }
      };

      child.stderr.on("data", onData);
      child.stdout.on("data", onData);

      child.on("error", (err) => {
        tunnelError = err && err.message ? err.message : String(err);
        tunnelRunning = false;
        tunnelProc = null;
        clearTimeout(timer);
        done();
      });

      child.on("exit", (code) => {
        if (tunnelProc === child) {
          tunnelProc = null;
        }
        if (!tunnelUrl) {
          tunnelError = `cloudflared exited with code ${code}`;
        }
        tunnelRunning = false;
        clearTimeout(timer);
        done();
      });
    });

    return getState();
  }

  async function start() {
    if (!running) {
      server = http.createServer((req, res) => {
        handleHttpRequest(req, res).catch((err) => {
          if (!res.headersSent) {
            sendJson(res, 500, { error: "internal_error", message: err.message });
          } else {
            res.end();
          }
        });
      });
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.port, config.bindHost, () => {
          server.removeListener("error", reject);
          const addr = server.address();
          boundPort = addr && typeof addr === "object" ? addr.port : config.port;
          running = true;
          resolve();
        });
      });
    }
    if (config.tunnelMode === "cloudflared" || config.tunnelMode === "custom") {
      await startTunnel(config.tunnelMode);
    }
    return getState();
  }

  async function stop() {
    stopTunnel();
    for (const s of sseStreams) {
      try {
        s.end();
      } catch {
        // Ignore closed stream.
      }
    }
    sseStreams.clear();
    if (server) {
      const srv = server;
      server = null;
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    running = false;
    return getState();
  }

  return {
    getState,
    getFullToken,
    updateConfig,
    rotateToken,
    start,
    stop,
    startTunnel,
    stopTunnel,
    handleHttpRequest,
  };
}

module.exports = {
  createRemoteMcpManager,
};
