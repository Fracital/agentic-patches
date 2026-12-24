import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const {
  AccountProxyManager,
  HOLYWISP_BIN,
  HOLYWISP_SSH_CONFIG_PATH,
  HOLYWISP_SLUG_RE,
  isValidHolywispSlug,
  formatHolywispSshConfig,
  syncHolywispSshConfig,
} = require(ACCOUNT_PROXY_PATH);

const ACCOUNT_PROXY_SRC = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function makeMockRes() {
  let statusCode = 0;
  let headers = {};
  let body = "";
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = { ...hdrs };
    },
    end(chunk = "") {
      body += chunk ? String(chunk) : "";
    },
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get rawBody() {
      return body;
    },
    json() {
      return JSON.parse(body || "{}");
    },
  };
}

function makeTempSshConfigPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-holywisp-test-"));
  return { dir, filePath: path.join(dir, "20-holywisp-envs.conf") };
}

test("isValidHolywispSlug accepts valid slugs and rejects unsafe input", () => {
  assert.equal(HOLYWISP_BIN, "/home/dev/.local/bin/holywisp");
  assert.equal(HOLYWISP_SSH_CONFIG_PATH, "/home/dev/.ssh/config.d/20-holywisp-envs.conf");
  assert.equal(String(HOLYWISP_SLUG_RE), "/^[a-zA-Z0-9._-]+$/");

  for (const valid of ["infra", "wisp.baby", "agentic-patches", "holyWisp", "env_01", "v1.2-rc3"]) {
    assert.equal(isValidHolywispSlug(valid), true, `expected valid: ${valid}`);
  }

  for (const invalid of [
    "",
    ".",
    "..",
    "../etc/passwd",
    "foo/bar",
    "foo bar",
    "foo;rm -rf /",
    "$(whoami)",
    "foo|bar",
    "foo\nbar",
    null,
    undefined,
    123,
  ]) {
    assert.equal(isValidHolywispSlug(invalid), false, `expected invalid: ${String(invalid)}`);
  }
});

test("formatHolywispSshConfig and syncHolywispSshConfig write mode 0600 entries", async () => {
  const envs = [
    {
      id: "vibeos-1",
      owner: "dev",
      private_ip: "10.99.0.12",
      ssh_port: 22001,
      state: "running",
      repo: "vibeos",
    },
    {
      id: "holyWisp-2",
      owner: "vida",
      private_ip: "10.99.0.13",
      ssh_port: 22002,
      state: "running",
      repo: "holyWisp",
    },
  ];

  const text = formatHolywispSshConfig(envs);
  assert.match(text, /Host hw-env-vibeos-1/);
  assert.match(text, /HostName 10\.99\.0\.12/);
  assert.match(text, /Port 22001/);
  assert.match(text, /User dev/);
  assert.match(text, /Host hw-env-holyWisp-2/);
  assert.match(text, /HostName 10\.99\.0\.13/);
  assert.match(text, /Port 22002/);
  assert.match(text, /User vida/);
  assert.match(text, /IdentitiesOnly yes/);

  const { dir, filePath } = makeTempSshConfigPath();
  try {
    const res = await syncHolywispSshConfig(envs, filePath);
    assert.equal(res.sshConfigPath, filePath);
    assert.equal(res.entryCount, 2);
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);
    const written = fs.readFileSync(filePath, "utf8");
    assert.equal(written, text);

    const emptyRes = await syncHolywispSshConfig([], filePath);
    assert.equal(emptyRes.entryCount, 0);
    assert.match(fs.readFileSync(filePath, "utf8"), /No active holywisp environments/);
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("holywisp API routes handle GET, up, destroy, ssh-sync, OPTIONS, and validation", async () => {
  const { dir, filePath } = makeTempSshConfigPath();
  const calls = [];
  let liveEnvs = [
    {
      id: "infra-1",
      owner: "dev",
      repo: "infra",
      state: "running",
      private_ip: "10.99.0.10",
      ssh_port: 22010,
      int_url: "https://infra-1.env.int.eli.gift/",
      vibeos_url: "https://vibeos.fracit.al/env/infra-1",
    },
  ];
  const sampleProfiles = [
    { slug: "infra", toolchain: "ansible", path: "/home/dev/src/infra" },
    { slug: "vibeos", toolchain: "rust,node", path: "/home/dev/src/vibeos" },
  ];

  const proxy = Object.create(AccountProxyManager.prototype);
  proxy.holywispBin = "/home/dev/.local/bin/holywisp";
  proxy.holywispSshConfigPath = filePath;
  proxy.holywispExecFile = (bin, args, _opts, cb) => {
    calls.push({ bin, args: [...args] });
    if (args[0] === "env" && args[1] === "list") {
      cb(null, JSON.stringify(liveEnvs), "");
      return;
    }
    if (args[0] === "env" && args[1] === "profiles") {
      cb(null, JSON.stringify(sampleProfiles), "");
      return;
    }
    if (args[0] === "env" && args[1] === "up") {
      const slug = args[2];
      liveEnvs = [
        ...liveEnvs,
        {
          id: `${slug}-2`,
          owner: "dev",
          repo: slug,
          state: "running",
          private_ip: "10.99.0.11",
          ssh_port: 22011,
          int_url: `https://${slug}-2.env.int.eli.gift/`,
          vibeos_url: `https://vibeos.fracit.al/env/${slug}-2`,
        },
      ];
      cb(null, `up ${slug}\n`, "");
      return;
    }
    if (args[0] === "env" && args[1] === "destroy") {
      const id = args[2];
      liveEnvs = liveEnvs.filter((e) => e.id !== id);
      cb(null, `destroyed ${id}\n`, "");
      return;
    }
    cb(new Error(`unexpected args: ${args.join(" ")}`), "", "");
  };

  try {
    // OPTIONS CORS preflight
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "OPTIONS" }, res, null);
      assert.equal(res.status, 204);
      assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
    }

    // GET /_agy/holywisp/envs
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "GET" }, res, null);
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.sshConfigPath, filePath);
      assert.equal(data.envs.length, 1);
      assert.equal(data.envs[0].sshHost, "hw-env-infra-1");
      assert.equal(data.profiles.length, 2);
    }

    // POST /_agy/holywisp/envs/up rejects invalid slug
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/up",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ repoOrName: "bad;id" }))
      );
      assert.equal(res.status, 400);
      assert.equal(res.json().ok, false);
    }

    // POST /_agy/holywisp/envs/up provisions and writes SSH config (0600)
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/up",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ repoOrName: "vibeos" }))
      );
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.envs.length, 2);
      assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
      const cfg = fs.readFileSync(filePath, "utf8");
      assert.match(cfg, /Host hw-env-infra-1/);
      assert.match(cfg, /Host hw-env-vibeos-2/);
    }

    // POST /_agy/holywisp/envs/destroy rejects invalid id
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/destroy",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ id: "../nope" }))
      );
      assert.equal(res.status, 400);
      assert.equal(res.json().ok, false);
    }

    // POST /_agy/holywisp/envs/destroy removes env and re-syncs SSH config
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/destroy",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ id: "vibeos-2" }))
      );
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.envs.length, 1);
      const cfg = fs.readFileSync(filePath, "utf8");
      assert.match(cfg, /Host hw-env-infra-1/);
      assert.doesNotMatch(cfg, /Host hw-env-vibeos-2/);
    }

    // POST /_agy/holywisp/envs/ssh-sync regenerates SSH config
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/envs/ssh-sync", { method: "POST" }, res, null);
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.entryCount, 1);
      assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
    }

    // Unknown endpoint -> 404
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/unknown", { method: "GET" }, res, null);
      assert.equal(res.status, 404);
      assert.equal(res.json().ok, false);
    }

    assert.ok(calls.some((c) => c.args.join(" ") === "env up vibeos"));
    assert.ok(calls.some((c) => c.args.join(" ") === "env destroy vibeos-2"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("accountProxy.js dispatches /_agy/holywisp and uses execFile", () => {
  assert.match(
    ACCOUNT_PROXY_SRC,
    /earlyPath === "\/_agy\/holywisp" \|\| earlyPath\.startsWith\("\/_agy\/holywisp\/"\)/
  );
  assert.match(ACCOUNT_PROXY_SRC, /const \{ execFile, spawn, spawnSync \} = require\("child_process"\)/);
  assert.match(ACCOUNT_PROXY_SRC, /handleHolywispApiRequest\(/);
});

test("live.js and live.css wire Dev Envs footer trigger, modal, actions, and cleanup", () => {
  for (const route of [
    "/_agy/holywisp/envs",
    "/_agy/holywisp/envs/up",
    "/_agy/holywisp/envs/destroy",
    "/_agy/holywisp/envs/ssh-sync",
  ]) {
    assert.ok(LIVE_SRC.includes(route), `live.js missing route ${route}`);
  }

  for (const marker of [
    'data-testid", "agy-dev-envs-modal"',
    'data-testid", "agy-dev-envs-ssh-sync"',
    'data-testid", "agy-dev-envs-active-list"',
    'data-testid", "agy-dev-envs-profiles-list"',
    'data-agy-ssh-dev-envs", "1"',
    '[data-testid="project-selector-connect-ssh-host"], [data-testid="project-selector-ssh-host-search"], [data-testid="ssh-machine-switcher-status"], [data-testid="ssh-machine-switcher-this-computer"], [data-testid="ssh-connect-host-option"], [data-testid="ssh-connect-host-group-label"]',
    'targetContainer.insertBefore(sec, insertBeforeEl);',
    '[role="menu"], [role="listbox"], .agy-overlay, [data-base-ui-portal] > div, [data-radix-popper-content-wrapper] > div',
    "agy-ssh-dev-envs-quick-row",
    "agy-ssh-dev-envs-select",
    "agy-ssh-dev-envs-up-btn",
    "refreshOpenSshDropdownSections(",
    "enhanceEnvironmentPickerMenu(",
    "data-agy-vibeos-env-item",
    '[data-testid="location-cloud"]',
    "enhanceOpenSshDropdown(",
    "Dev Envs",
    "Copy SSH",
    "Open URL",
    "Open vibeOS",
    "Destroy",
    "Sync SSH Config",
    "closeDevEnvsModal();",
    "closeComposerEnvScopeMenu();",
    "ensureDevEnvsTrigger(",
  ]) {
    assert.ok(LIVE_SRC.includes(marker), `live.js missing UI hook: ${marker}`);
  }

  assert.doesNotMatch(
    LIVE_SRC,
    /if \(needDropdown\)[\s\S]{0,400}ensureComposerEnvScopeTrigger\(\);/,
    "popupInstantObserver must not inject composer env-scope pill"
  );
  assert.doesNotMatch(
    LIVE_SRC,
    /function ensureDevEnvsTrigger\(\)[\s\S]{0,400}ensureComposerEnvScopeTrigger\(\);/,
    "ensureDevEnvsTrigger must not inject composer env-scope pill"
  );

  for (const cssSelector of [
    ".agy-env-picker-vibeos-item",
    ".agy-ssh-dev-envs-section",
    "#agy-dev-envs-backdrop",
    "#agy-dev-envs-modal",
    ".agy-dev-envs-profiles-grid",
    ".agy-dev-envs-card",
  ]) {
    assert.ok(LIVE_CSS.includes(cssSelector), `live.css missing selector: ${cssSelector}`);
  }
  assert.ok(!LIVE_CSS.includes("#agy-env-scope-trigger"), "live.css should not style removed composer pill");
});

test("enhanceOpenSshDropdown injects Dev Environments section into ssh-machine-switcher menu", () => {
  function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `missing function ${name}`);
    let depth = 0;
    for (let i = src.indexOf("{", start); i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}`);
  }

  class FakeHTMLElement {
    constructor(tag = "DIV", attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.attrs = new Map(Object.entries(attrs));
      this.children = [];
      this.parentElement = null;
      this.className = "";
      this.textContent = "";
      this.title = "";
      this.value = "";
      this.disabled = false;
      this.isConnected = true;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      this.isConnected = false;
    }
    addEventListener() {}
    matches(sel) {
      for (const raw of String(sel).split(",")) {
        const p = raw.trim();
        if (!p) continue;
        if (p.startsWith(".") && this.className.split(/\s+/).includes(p.slice(1))) return true;
        const mAttr = p.match(/^\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
        if (mAttr) {
          const [, k, v] = mAttr;
          if (v === undefined ? this.attrs.has(k) : this.attrs.get(k) === v) return true;
        }
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) {
      for (const child of this.children) {
        if (child.matches(sel)) return child;
        const nested = child.querySelector(sel);
        if (nested) return nested;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      for (const child of this.children) {
        if (child.matches(sel)) out.push(child);
        out.push(...child.querySelectorAll(sel));
      }
      return out;
    }
  }

  const root = new FakeHTMLElement("BODY");
  const menu = new FakeHTMLElement("DIV", { role: "menu" });
  const statusEl = new FakeHTMLElement("DIV", { "data-testid": "ssh-machine-switcher-status" });
  const thisCompEl = new FakeHTMLElement("DIV", { "data-testid": "ssh-machine-switcher-this-computer" });
  menu.appendChild(statusEl);
  menu.appendChild(thisCompEl);
  root.appendChild(menu);

  const enhanceEnvSrc = extractFunction(LIVE_SRC, "enhanceEnvironmentPickerMenu");
  const enhanceSrc = extractFunction(LIVE_SRC, "enhanceOpenSshDropdown");
  const refreshSrc = extractFunction(LIVE_SRC, "refreshOpenSshDropdownSections");
  const sandbox = {
    HTMLElement: FakeHTMLElement,
    document: {
      createElement: (tag) => new FakeHTMLElement(tag),
      querySelectorAll: (sel) => root.querySelectorAll(sel),
    },
    window: { open: () => {} },
    setTimeout: () => 1,
    DEV_ENVS_MODAL_BACKDROP_ID: "agy-dev-envs-backdrop",
    MENU_ID: "agy-account-menu",
    devEnvsInitialFetchStarted: true,
    devEnvsState: {
      loaded: true,
      loading: false,
      envs: [
        {
          id: "infra-1",
          sshHost: "hw-env-infra-1",
          repo: "infra",
          intUrl: "https://infra-1.env.int.eli.gift/",
        },
      ],
      profiles: [{ slug: "infra" }, { slug: "vibeos" }],
    },
    refreshDevEnvsState: () => Promise.resolve(),
    copyTextToClipboard: () => Promise.resolve(),
    destroyDevEnv: () => Promise.resolve(),
    provisionDevEnv: () => Promise.resolve(),
    openDevEnvsModal: () => {},
    syncDevEnvsSshConfig: () => Promise.resolve(),
  };

  const api = vm.runInNewContext(
    `${refreshSrc}\n${enhanceEnvSrc}\n${enhanceSrc}\n({ enhanceOpenSshDropdown, refreshOpenSshDropdownSections })`,
    sandbox
  );

  api.enhanceOpenSshDropdown();
  const injected = menu.querySelectorAll('[data-agy-ssh-dev-envs="1"]');
  assert.equal(injected.length, 1, "should inject exactly one Dev Environments section inside [role=menu]");
  const sec = injected[0];
  assert.ok(sec.querySelector(".agy-ssh-dev-envs-copy"), "should render Copy SSH button");
  assert.ok(sec.querySelector(".agy-ssh-dev-envs-action-mini"), "should render Open button");
  assert.ok(sec.querySelector(".agy-ssh-dev-envs-destroy"), "should render Destroy button");
  assert.ok(sec.querySelector(".agy-ssh-dev-envs-select"), "should render profile select");
  assert.ok(sec.querySelector(".agy-ssh-dev-envs-up-btn"), "should render Up button");
  assert.equal(sec.querySelectorAll(".agy-ssh-dev-envs-action").length, 2, "should render Manage... and Sync SSH");

  // Re-running enhanceOpenSshDropdown must not duplicate the section.
  api.enhanceOpenSshDropdown();
  assert.equal(menu.querySelectorAll('[data-agy-ssh-dev-envs="1"]').length, 1);

  // refreshOpenSshDropdownSections replaces the section in place.
  sandbox.devEnvsState.envs = [];
  api.refreshOpenSshDropdownSections();
  assert.equal(menu.querySelectorAll('[data-agy-ssh-dev-envs="1"]').length, 1);
  assert.ok(menu.querySelector(".agy-ssh-dev-envs-empty"), "refreshed section should reflect updated empty state");
});

test("enhanceEnvironmentPickerMenu inserts vibeOS immediately after Remote and updates live", () => {
  function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `missing function ${name}`);
    let depth = 0;
    for (let i = src.indexOf("{", start); i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}`);
  }

  class FakeHTMLElement {
    constructor(tag = "DIV", attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.attrs = new Map(Object.entries(attrs));
      this.children = [];
      this.parentElement = null;
      this.className = "";
      this._textContent = "";
      this.innerHTML = "";
      this.listeners = new Map();
      this.isConnected = true;
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.children = [];
      this._textContent = String(v ?? "");
    }
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    insertBefore(newNode, refNode) {
      newNode.parentElement = this;
      if (!refNode) {
        this.children.push(newNode);
        return newNode;
      }
      const idx = this.children.indexOf(refNode);
      if (idx < 0) {
        this.children.push(newNode);
      } else {
        this.children.splice(idx, 0, newNode);
      }
      return newNode;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      this.isConnected = false;
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    dispatchEvent(ev) {
      const list = this.listeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    }
    matches(sel) {
      for (const raw of String(sel).split(",")) {
        const p = raw.trim();
        if (!p) continue;
        if (p === "*") return true;
        if (p.startsWith(".") && this.className.split(/\s+/).includes(p.slice(1))) return true;
        const mAttr = p.match(/^\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
        if (mAttr) {
          const [, k, v] = mAttr;
          if (v === undefined ? this.attrs.has(k) : this.attrs.get(k) === v) return true;
        }
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) {
      for (const child of this.children) {
        if (child.matches(sel)) return child;
        const nested = child.querySelector(sel);
        if (nested) return nested;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      for (const child of this.children) {
        if (child.matches(sel)) out.push(child);
        out.push(...child.querySelectorAll(sel));
      }
      return out;
    }
  }

  const root = new FakeHTMLElement("BODY");
  const menu = new FakeHTMLElement("DIV", { role: "menu" });
  const localItem = new FakeHTMLElement("DIV", { role: "menuitem", "data-testid": "location-local" });
  localItem.textContent = "devbox\nRuns on devbox";
  const remoteItem = new FakeHTMLElement("DIV", { role: "menuitem", "data-testid": "location-cloud" });
  remoteItem.textContent = "Remote";
  const separator = new FakeHTMLElement("DIV", { role: "separator" });
  const sshItem = new FakeHTMLElement("DIV", { role: "menuitem", "data-testid": "project-selector-ssh-host-trigger" });
  sshItem.textContent = "SSH Host";
  menu.appendChild(localItem);
  menu.appendChild(remoteItem);
  menu.appendChild(separator);
  menu.appendChild(sshItem);
  root.appendChild(menu);

  let modalOpened = 0;
  let escapeDispatched = 0;
  const scheduled = [];
  const enhanceEnvSrc = extractFunction(LIVE_SRC, "enhanceEnvironmentPickerMenu");
  const enhanceSshSrc = extractFunction(LIVE_SRC, "enhanceOpenSshDropdown");
  const refreshSrc = extractFunction(LIVE_SRC, "refreshOpenSshDropdownSections");
  const sandbox = {
    HTMLElement: FakeHTMLElement,
    KeyboardEvent: class KeyboardEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.key = init.key || "";
        this.bubbles = Boolean(init.bubbles);
      }
    },
    document: {
      createElement: (tag) => new FakeHTMLElement(tag),
      querySelectorAll: (sel) => root.querySelectorAll(sel),
      dispatchEvent: (ev) => {
        if (ev?.type === "keydown" && ev?.key === "Escape") escapeDispatched += 1;
      },
    },
    window: { open: () => {} },
    setTimeout: (fn) => {
      scheduled.push(fn);
      return scheduled.length;
    },
    DEV_ENVS_MODAL_BACKDROP_ID: "agy-dev-envs-backdrop",
    MENU_ID: "agy-account-menu",
    devEnvsInitialFetchStarted: true,
    devEnvsState: {
      loaded: true,
      loading: false,
      envs: [{ id: "powermouse", sshHost: "hw-env-powermouse", repo: "powermouse" }],
      profiles: [{ slug: "powermouse" }],
    },
    refreshDevEnvsState: () => Promise.resolve(),
    copyTextToClipboard: () => Promise.resolve(),
    destroyDevEnv: () => Promise.resolve(),
    provisionDevEnv: () => Promise.resolve(),
    openDevEnvsModal: () => {
      modalOpened += 1;
    },
    syncDevEnvsSshConfig: () => Promise.resolve(),
  };

  const api = vm.runInNewContext(
    `${refreshSrc}\n${enhanceEnvSrc}\n${enhanceSshSrc}\n({ enhanceEnvironmentPickerMenu, enhanceOpenSshDropdown, refreshOpenSshDropdownSections })`,
    sandbox
  );

  api.enhanceEnvironmentPickerMenu();
  assert.equal(menu.children.length, 5, "should insert vibeOS row into menu");
  assert.equal(menu.children[0], localItem);
  assert.equal(menu.children[1], remoteItem);
  const vibeosRow = menu.children[2];
  assert.equal(vibeosRow.getAttribute("data-agy-vibeos-env-item"), "1");
  assert.equal(vibeosRow.getAttribute("role"), "button");
  assert.equal(menu.children[3], separator);
  assert.equal(menu.children[4], sshItem);
  assert.equal(vibeosRow.querySelector(".agy-env-picker-vibeos-title").textContent, "vibeOS");
  assert.equal(
    vibeosRow.querySelector(".agy-env-picker-vibeos-subtitle").textContent,
    "1 active · Runs in a vibeOS / holyWisp env"
  );

  // Re-running must not duplicate.
  api.enhanceEnvironmentPickerMenu();
  assert.equal(menu.querySelectorAll('[data-agy-vibeos-env-item="1"]').length, 1);

  // Updating envs and calling refreshOpenSshDropdownSections updates subtitle in place.
  sandbox.devEnvsState.envs = [];
  api.refreshOpenSshDropdownSections();
  assert.equal(menu.querySelectorAll('[data-agy-vibeos-env-item="1"]').length, 1);
  assert.equal(
    vibeosRow.querySelector(".agy-env-picker-vibeos-subtitle").textContent,
    "Runs in a vibeOS / holyWisp env"
  );

  // Clicking the vibeOS row dispatches Escape and defers opening the Dev Envs modal via setTimeout(..., 0).
  let prevented = false;
  let stopped = false;
  vibeosRow.dispatchEvent({
    type: "click",
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(escapeDispatched, 1);
  assert.equal(modalOpened, 0, "modal open should be deferred past Escape dispatch");
  assert.equal(scheduled.length, 1);
  scheduled[0]();
  assert.equal(modalOpened, 1);
});
