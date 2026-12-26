import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COS_UI_PATH = path.join(REPO_ROOT, "patches/antigravity/cosUi.js");

class MiniElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.type = "";
    this.checked = false;
    this.hidden = false;
    this.id = "";
    this.placeholder = "";
    this._attrs = new Map();
    this._listeners = new Map();
  }
  setAttribute(name, value) {
    const val = String(value);
    this._attrs.set(name, val);
    if (name === "id") this.id = val;
    if (name === "class") this.className = val;
  }
  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  appendChild(child) {
    if (!child) return child;
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes) {
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this._listeners.get(ev.type) || [];
    for (const fn of list) fn.call(this, ev);
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSimpleSelector(child, selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchesSimpleSelector(el, selector) {
  const s = String(selector || "").trim();
  const attrEq = /^\[([^=\]]+)=['"]([^'"]*)['"]\]$/.exec(s);
  if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
  const attrHas = /^\[([^=\]]+)\]$/.exec(s);
  if (attrHas) return el.getAttribute(attrHas[1]) !== null;
  if (s.startsWith("#")) return el.id === s.slice(1);
  if (s.startsWith(".")) return String(el.className || "").split(/\s+/).includes(s.slice(1));
  return el.tagName === s.toUpperCase();
}

function createSyntheticEnv(fetchImpl) {
  const byId = new Map();
  const doc = {
    head: null,
    createElement(tag) {
      return new MiniElement(tag, doc);
    },
    getElementById(id) {
      return byId.get(id) || null;
    },
  };
  doc.head = new MiniElement("head", doc);
  const origAppend = doc.head.appendChild.bind(doc.head);
  doc.head.appendChild = (child) => {
    if (child?.id) byId.set(child.id, child);
    return origAppend(child);
  };

  const windowObj = {
    __agyPersonaProxyBase: undefined,
    __agyDiscoveredProxyPort: undefined,
    localStorage: { getItem: () => null },
    fetch: fetchImpl,
  };

  const sandbox = {
    window: windowObj,
    document: doc,
    fetch: fetchImpl,
    console,
    URL,
    Number,
    Boolean,
    String,
    Array,
    Object,
    Date,
    Promise,
  };
  sandbox.globalThis = sandbox;

  const src = fs.readFileSync(COS_UI_PATH, "utf8");
  vm.runInNewContext(src, sandbox, { filename: COS_UI_PATH });

  return { window: windowObj, document: doc };
}

test("cosUi renders all 7 COS sections and handles config/plugin toggles cleanly", async () => {
  const calls = [];
  const statusPayload = {
    running: true,
    pid: 4242,
    port: 31999,
    config: {
      roots: ["/home/dev/src/infra"],
      readOnly: false,
      capabilities: {
        browse: true,
        search: true,
        read: true,
        metadata: true,
        create: true,
        edit: true,
        move: true,
        deleteFile: false,
        command: true,
        screen: false,
        control: false,
        clipboardRead: false,
        clipboardWrite: false,
      },
      commandAllowlist: { enabled: false, mode: "allow", rules: ["git status"] },
      ui: {
        mentionCore: true,
        mentionPlugins: true,
        autoRefreshPlugins: true,
        autoSelectSkills: false,
      },
      autoContinue: true,
      sessions: { record: true, retainDays: 14, storageLimitGiB: 2, renameWebChatTitles: false, checkWebChatTitles: false },
      compaction: { auto: false, handoffPrompt: "", loopPrompt: "" },
      tunnel: { kind: "cloudflare", tunnelId: "t-1", desktopTunnelId: "", pluginsTunnelId: "", binaryPath: "" },
      connectorSuffix: "-dev",
      mcp: { instructions: "", persistentUrls: true, suppressUnattributedNotices: false, browserToolsEnabled: true },
      controlApi: { enabled: true, allowActions: false },
      projects: { codeCheckpoints: true },
    },
    plugins: [
      { id: "holywisp", name: "holyWisp", enabled: true, toolCount: 359 },
    ],
    sessions: [
      { id: "sess-1", name: "worker-1", status: "running", running: true },
    ],
  };

  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || "GET";
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, body });
    if (method === "GET" && url.endsWith("/_agy/cos/status")) {
      return { ok: true, status: 200, json: async () => statusPayload };
    }
    if (method === "POST" && url.endsWith("/_agy/cos/config")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (method === "POST" && url.endsWith("/_agy/cos/plugins/toggle")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const { window, document } = createSyntheticEnv(fetchImpl);
  assert.equal(typeof window.__agyCosUi?.renderInto, "function");
  assert.equal(typeof window.__agyCosUi?.refresh, "function");

  const container = document.createElement("div");
  window.__agyCosUi.renderInto(container);

  const sections = container.querySelectorAll("[data-cos-section]").map((el) => el.getAttribute("data-cos-section"));
  assert.deepEqual(sections, [
    "status",
    "roots",
    "capabilities",
    "plugins",
    "ui-automation",
    "sessions-compaction",
    "tunnel-mcp",
  ]);

  await window.__agyCosUi.refresh();
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].url, "http://127.0.0.1:29413/_agy/cos/status");

  const readOnlyToggle = container.querySelector('[data-cos-key="readOnly"]');
  assert.ok(readOnlyToggle, "readOnly toggle should exist");
  readOnlyToggle.checked = true;
  readOnlyToggle.dispatchEvent({ type: "change" });
  await new Promise((r) => setImmediate(r));

  const configCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/_agy/cos/config"));
  assert.ok(configCall, "Expected POST /_agy/cos/config");
  assert.deepEqual(configCall.body, { readOnly: true });

  const pluginWrap = container.querySelector('[data-cos-plugin="holywisp"]');
  assert.ok(pluginWrap, "holywisp plugin row should exist");
  const pluginCheckbox = pluginWrap.querySelector("input");
  assert.ok(pluginCheckbox, "holywisp plugin checkbox should exist");
  pluginCheckbox.checked = false;
  pluginCheckbox.dispatchEvent({ type: "change" });
  await new Promise((r) => setImmediate(r));

  const pluginCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/_agy/cos/plugins/toggle"));
  assert.ok(pluginCall, "Expected POST /_agy/cos/plugins/toggle");
  assert.deepEqual(pluginCall.body, { id: "holywisp", name: "holyWisp", enabled: false });

  const delCapToggle = container.querySelector('[data-cos-key="capabilities.deleteFile"]');
  assert.ok(delCapToggle, "capabilities.deleteFile toggle should exist");
  delCapToggle.checked = true;
  delCapToggle.dispatchEvent({ type: "change" });
  await new Promise((r) => setImmediate(r));

  const capCall = calls.filter((c) => c.method === "POST" && c.url.endsWith("/_agy/cos/config"))[1];
  assert.deepEqual(capCall.body, { capabilities: { deleteFile: true } });
});

test("cosUi falls back from dead discovered proxy port to http://127.0.0.1:29413", async () => {
  const attempted = [];
  const fetchImpl = async (url) => {
    attempted.push(url);
    if (url.startsWith("http://127.0.0.1:36493")) {
      throw new TypeError("Failed to fetch");
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        running: true,
        pid: 1234,
        port: 33373,
        config: { roots: [] },
        plugins: [],
        sessions: [],
      }),
    };
  };
  const { window, document } = createSyntheticEnv(fetchImpl);
  window.__agyPersonaProxyBase = "http://127.0.0.1:36493";

  const container = document.createElement("div");
  window.__agyCosUi.renderInto(container);
  await window.__agyCosUi.refresh();

  assert.equal(attempted[0], "http://127.0.0.1:36493/_agy/cos/status");
  assert.equal(attempted[1], "http://127.0.0.1:29413/_agy/cos/status");
  const subtitle = container.querySelector(".agy-cos-subtitle");
  assert.ok(subtitle);
  assert.match(subtitle.textContent, /127\.0\.0\.1:29413/);
});
