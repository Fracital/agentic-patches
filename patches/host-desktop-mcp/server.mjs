#!/usr/bin/env node
/**
 * host-desktop-mcp: zero-dependency Linux desktop computer-use and live
 * Firefox WebDriver BiDi MCP server (JSON-RPC 2.0 over stdio), with
 * transparent loopback SSH reverse-tunnel bridge forwarding for remote hosts.
 */
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BRIDGE_PORT,
  DEFAULT_TOKEN_PATH,
  HostDesktopBackend,
  detectSessionInfo,
  readBridgeToken,
} from "./backend.mjs";

const SERVER_INFO = {
  name: "host-desktop-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";

export const HOST_DESKTOP_TOOLS = [
  {
    name: "desktop_screen_info",
    description:
      "Return desktop session metadata (Wayland/X11/headless, desktop environment, detected screen geometry, available screenshot/input/clipboard backends, and Firefox BiDi status).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "desktop_screenshot",
    description:
      "Capture a PNG screenshot of the host desktop (auto-detects spectacle, grim, gnome-screenshot, scrot, import). Returns file metadata plus an inline base64 PNG image block.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Optional output PNG file path." },
        includeImage: {
          type: "boolean",
          description: "Include base64 PNG image content block in MCP response (default true).",
        },
      },
    },
  },
  {
    name: "desktop_click",
    description: "Move pointer to (x, y) and click a mouse button (left, right, or middle) once or twice.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "Screen X coordinate in pixels." },
        y: { type: "number", description: "Screen Y coordinate in pixels." },
        button: {
          type: "string",
          enum: ["left", "right", "middle"],
          description: "Mouse button (default left).",
        },
        clicks: { type: "integer", description: "Click count: 1 for single click, 2 for double click (default 1)." },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "desktop_move",
    description: "Move the desktop mouse pointer to absolute screen coordinates (x, y).",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "Screen X coordinate in pixels." },
        y: { type: "number", description: "Screen Y coordinate in pixels." },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "desktop_drag",
    description: "Press left mouse button at (x1, y1), drag to (x2, y2), and release.",
    inputSchema: {
      type: "object",
      properties: {
        x1: { type: "number", description: "Start X coordinate in pixels." },
        y1: { type: "number", description: "Start Y coordinate in pixels." },
        x2: { type: "number", description: "End X coordinate in pixels." },
        y2: { type: "number", description: "End Y coordinate in pixels." },
      },
      required: ["x1", "y1", "x2", "y2"],
    },
  },
  {
    name: "desktop_scroll",
    description: "Scroll vertically at optional (x, y) coordinates. Positive deltaY scrolls down, negative scrolls up.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "Optional screen X coordinate to move to before scrolling." },
        y: { type: "number", description: "Optional screen Y coordinate to move to before scrolling." },
        deltaY: { type: "number", description: "Vertical scroll delta (positive = down, negative = up)." },
      },
      required: ["deltaY"],
    },
  },
  {
    name: "desktop_type",
    description: "Type text into the currently focused desktop window, with optional Enter submit.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to type." },
        submit: { type: "boolean", description: "If true, press Return after typing (default false)." },
      },
      required: ["text"],
    },
  },
  {
    name: "desktop_key",
    description: "Send a keyboard key or key chord to the desktop (e.g. Return, Escape, Tab, ctrl+l, alt+F4).",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Key name or chord like Return, Escape, ctrl+l." },
      },
      required: ["key"],
    },
  },
  {
    name: "desktop_clipboard_get",
    description: "Read the current text contents of the desktop clipboard (wl-paste, xclip, or xsel).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "desktop_clipboard_set",
    description: "Write text to the desktop clipboard (wl-copy, xclip, or xsel).",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to place on the clipboard." },
      },
      required: ["text"],
    },
  },
  {
    name: "desktop_open_url",
    description: "Open a URL on the host desktop via xdg-open or directly in Firefox.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL to open." },
        browser: {
          type: "string",
          enum: ["default", "firefox"],
          description: "Optional launcher override ('firefox' launches firefox directly).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "firefox_list_tabs",
    description:
      "List open browsing contexts (tabs and frames) in a live Firefox instance running with --remote-debugging-port 9222.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "firefox_navigate",
    description: "Navigate a live Firefox tab (or the first open tab if context is omitted) to a URL via WebDriver BiDi.",
    inputSchema: {
      type: "object",
      properties: {
        context: { type: "string", description: "Optional Firefox browsingContext ID (defaults to first open tab)." },
        url: { type: "string", description: "Target URL." },
        wait: {
          type: "string",
          enum: ["none", "interactive", "complete"],
          description: "BiDi navigation readiness state (default complete).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "firefox_screenshot",
    description:
      "Capture a PNG screenshot of a live Firefox tab via WebDriver BiDi. Returns metadata plus an inline base64 PNG image block.",
    inputSchema: {
      type: "object",
      properties: {
        context: { type: "string", description: "Optional Firefox browsingContext ID (defaults to first open tab)." },
        path: { type: "string", description: "Optional output PNG file path." },
        includeImage: {
          type: "boolean",
          description: "Include base64 PNG image content block in MCP response (default true).",
        },
      },
    },
  },
  {
    name: "firefox_eval",
    description: "Evaluate a JavaScript expression in a live Firefox tab via WebDriver BiDi and return the serialized result.",
    inputSchema: {
      type: "object",
      properties: {
        context: { type: "string", description: "Optional Firefox browsingContext ID (defaults to first open tab)." },
        expression: { type: "string", description: "JavaScript expression to evaluate." },
        awaitPromise: { type: "boolean", description: "Await returned promises (default true)." },
      },
      required: ["expression"],
    },
  },
  {
    name: "firefox_click",
    description: "Click an element in a live Firefox tab by CSS selector or viewport (x, y) coordinates via WebDriver BiDi.",
    inputSchema: {
      type: "object",
      properties: {
        context: { type: "string", description: "Optional Firefox browsingContext ID (defaults to first open tab)." },
        selector: { type: "string", description: "CSS selector of the element to click." },
        x: { type: "number", description: "Viewport X coordinate (used when selector is omitted)." },
        y: { type: "number", description: "Viewport Y coordinate (used when selector is omitted)." },
      },
    },
  },
];

async function probeBridgeHealth(bridgeUrl, timeoutMs = 400) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/health`, { signal: controller.signal });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.ok ? json : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveRemoteBridgeConfig(opts = {}) {
  const env = opts.env || process.env;
  const tokenPath = opts.tokenPath || env.HOST_DESKTOP_TOKEN_PATH || DEFAULT_TOKEN_PATH;
  const explicitUrl = opts.bridgeUrl || env.HOST_DESKTOP_BRIDGE_URL || "";
  const token = opts.bridgeToken || readBridgeToken(tokenPath, env);

  if (explicitUrl) {
    return {
      enabled: true,
      url: explicitUrl.replace(/\/+$/, ""),
      token,
      reason: "explicit",
    };
  }

  if (token) {
    const defaultUrl = `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`;
    const health = await probeBridgeHealth(defaultUrl, 400);
    if (health) {
      const session = detectSessionInfo(env);
      const isRemoteHost = Boolean(health.hostname && health.hostname !== os.hostname());
      if (!session.hasLocalDisplay || isRemoteHost) {
        return {
          enabled: true,
          url: defaultUrl,
          token,
          reason: isRemoteHost ? "remote-tunnel-auto" : "headless-auto",
        };
      }
    }
  }

  return { enabled: false, url: null, token: null, reason: "local" };
}

export async function callRemoteBridge({ url, token, tool, args = {}, timeoutMs = 30000 }) {
  if (!token) {
    throw new Error(
      `Remote host desktop bridge at ${url} requires a bearer token. Run bridge.mjs --tunnel <host> or set HOST_DESKTOP_BRIDGE_TOKEN.`
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tool, args }),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {}
    if (!res.ok || !parsed?.ok) {
      const msg = parsed?.error || `HTTP ${res.status}: ${text.slice(0, 200)}`;
      throw new Error(`Remote bridge error: ${msg}`);
    }
    return parsed.result;
  } finally {
    clearTimeout(timer);
  }
}

function formatToolOutput(out, extraMeta = null) {
  if (out?.screenshot) {
    const { meta, imageBase64 } = out.screenshot;
    const mergedMeta = extraMeta ? { ...meta, ...extraMeta } : meta;
    const content = [{ type: "text", text: JSON.stringify(mergedMeta, null, 2) }];
    if (imageBase64) {
      content.push({ type: "image", data: imageBase64, mimeType: "image/png" });
    }
    return { content };
  }
  const data = extraMeta && out?.data && typeof out.data === "object" ? { ...out.data, ...extraMeta } : out?.data;
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export async function executeHostDesktopTool(name, args = {}, ctx = {}) {
  const validTool = HOST_DESKTOP_TOOLS.some((t) => t.name === name);
  if (!validTool) {
    throw new Error(`Unknown tool: ${name}`);
  }

  const remote = await resolveRemoteBridgeConfig(ctx);
  if (remote.enabled) {
    const out = await callRemoteBridge({
      url: remote.url,
      token: remote.token,
      tool: name,
      args,
    });
    return formatToolOutput(out, { viaBridge: remote.url });
  }

  const backend = ctx.backend || new HostDesktopBackend(ctx);
  const out = await backend.executeTool(name, args);
  return formatToolOutput(out);
}

export async function handleRpcMessage(msg, ctx = {}) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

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

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: HOST_DESKTOP_TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const { content } = await executeHostDesktopTool(toolName, toolArgs, ctx);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content,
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
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function startStdioServer() {
  const backend = new HostDesktopBackend();
  const ctx = { backend };
  const shutdown = () => {
    backend.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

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
    void handleRpcMessage(parsed, ctx).then((resp) => {
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    });
  });
  rl.on("close", () => {
    backend.shutdown();
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer();
}
