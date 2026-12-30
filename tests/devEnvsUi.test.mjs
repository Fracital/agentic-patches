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
  const expectedHolywispBin =
    process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "agentic-patches", "bin", "holywisp.exe")
      : path.join(os.homedir(), ".local", "bin", "holywisp");
  const expectedSshConfig = path.join(os.homedir(), ".ssh", "config.d", "20-holywisp-envs.conf");
  assert.equal(HOLYWISP_BIN, expectedHolywispBin);
  assert.equal(HOLYWISP_SSH_CONFIG_PATH, expectedSshConfig);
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
    if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o600);
    const written = fs.readFileSync(filePath, "utf8");
    assert.equal(written, text);

    const emptyRes = await syncHolywispSshConfig([], filePath);
    assert.equal(emptyRes.entryCount, 0);
    assert.match(fs.readFileSync(filePath, "utf8"), /No active holywisp environments/);
    if (process.platform !== "win32") assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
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
      if (process.platform !== "win32") assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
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
      if (process.platform !== "win32") assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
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
    "buildHolywispEnvSections(",
    "DEV_ENVS_RETRY_COOLDOWN_MS",
    "agy-env-picker-error",
    "agy-env-picker-retry",
    "agy-env-picker-sync-ssh",
    "Sync SSH Config",
    "refreshOpenSshDropdownSections(",
    "enhanceEnvironmentPickerMenu(",
    "data-agy-vibeos-env-sections",
    "data-agy-vibeos-env-item",
    "Running Environments",
    "Profiles",
    "Manage Environments...",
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
    ".agy-env-picker-sections",
    ".agy-env-picker-divider",
    ".agy-env-picker-section-header",
    ".agy-env-picker-scroll",
    ".agy-env-picker-item",
    ".agy-env-picker-ssh-btn",
    ".agy-ssh-dev-envs-section",
    "#agy-dev-envs-backdrop",
    "#agy-dev-envs-modal",
    ".agy-dev-envs-profiles-grid",
    ".agy-dev-envs-card",
  ]) {
    assert.ok(LIVE_CSS.includes(cssSelector), `live.css missing selector: ${cssSelector}`);
  }
  assert.ok(!LIVE_CSS.includes(".agy-env-picker-vibeos-item"), "live.css should not keep removed vibeos row selector");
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

  const buildSectionsSrc = extractFunction(LIVE_SRC, "buildHolywispEnvSections");
  const enhanceEnvSrc = extractFunction(LIVE_SRC, "enhanceEnvironmentPickerMenu");
  const enhanceSrc = extractFunction(LIVE_SRC, "enhanceOpenSshDropdown");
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
      dispatchEvent: () => {},
    },
    window: { open: () => {} },
    setTimeout: () => 1,
    DEV_ENVS_MODAL_BACKDROP_ID: "agy-dev-envs-backdrop",
    MENU_ID: "agy-account-menu",
    devEnvsInitialFetchStarted: true,
    devEnvsState: {
      loaded: true,
      loading: false,
      lastError: "",
      lastErrorAt: 0,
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
    `${buildSectionsSrc}\n${refreshSrc}\n${enhanceEnvSrc}\n${enhanceSrc}\n({ enhanceOpenSshDropdown, refreshOpenSshDropdownSections })`,
    sandbox
  );

  api.enhanceOpenSshDropdown();
  const injected = menu.querySelectorAll('[data-agy-ssh-dev-envs="1"]');
  assert.equal(injected.length, 1, "should inject exactly one Dev Environments section inside [role=menu]");
  const sec = injected[0];
  assert.ok(sec.className.includes("agy-env-picker-sections"), "SSH dropdown should use unified .agy-env-picker-sections");
  assert.equal(sec.querySelector(".agy-ssh-dev-envs-select"), null, "legacy select control must be removed");
  assert.equal(sec.querySelector(".agy-ssh-dev-envs-up-btn"), null, "legacy Up button must be removed");
  assert.equal(sec.querySelector(".agy-ssh-dev-envs-destroy"), null, "legacy inline x destroy button must be removed");
  assert.deepEqual(
    sec.querySelectorAll(".agy-env-picker-section-header").map((el) => el.textContent),
    ["Running Environments", "Profiles"]
  );
  assert.equal(sec.querySelectorAll('[data-testid="agy-env-picker-running-item"]').length, 1);
  assert.ok(sec.querySelector('[data-testid="agy-env-picker-ssh-btn"]'), "running env with URL should render SSH copy button");
  assert.equal(sec.querySelectorAll('[data-testid="agy-env-picker-profile-item"]').length, 2);
  assert.ok(sec.querySelector('[data-testid="agy-env-picker-sync-ssh"]'), "SSH dropdown should render Sync SSH Config row");
  assert.ok(sec.querySelector('[data-testid="agy-env-picker-manage"]'), "SSH dropdown should render Manage Environments... row");

  // Re-running enhanceOpenSshDropdown must not duplicate the section.
  api.enhanceOpenSshDropdown();
  assert.equal(menu.querySelectorAll('[data-agy-ssh-dev-envs="1"]').length, 1);

  // refreshOpenSshDropdownSections updates the section in place.
  sandbox.devEnvsState.envs = [];
  api.refreshOpenSshDropdownSections();
  assert.equal(menu.querySelectorAll('[data-agy-ssh-dev-envs="1"]').length, 1);
  assert.ok(menu.querySelector(".agy-env-picker-empty"), "refreshed section should reflect updated empty state");
});

test("enhanceEnvironmentPickerMenu inserts vertical sections after Remote and updates in place", async () => {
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
      this.type = "";
      this.title = "";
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
      for (const child of this.children) {
        child.parentElement = null;
        child.isConnected = false;
      }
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
      if (child.parentElement) child.remove();
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    }
    insertBefore(newNode, refNode) {
      if (newNode.parentElement) newNode.remove();
      newNode.parentElement = this;
      newNode.isConnected = true;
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
      const event = {
        ...ev,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() {
          this.defaultPrevented = true;
          ev.preventDefault?.();
        },
        stopPropagation() {
          this.propagationStopped = true;
          ev.stopPropagation?.();
        },
      };
      const list = this.listeners.get(event.type) || [];
      for (const fn of list) fn(event);
      if (!event.propagationStopped && this.parentElement) {
        this.parentElement.dispatchEvent(event);
      }
      return event;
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
  const staleLegacy = new FakeHTMLElement("DIV", { "data-agy-vibeos-env-item": "1" });
  staleLegacy.textContent = "vibeOS";
  const separator = new FakeHTMLElement("DIV", { role: "separator" });
  const sshItem = new FakeHTMLElement("DIV", { role: "menuitem", "data-testid": "project-selector-ssh-host-trigger" });
  sshItem.textContent = "SSH Host";
  menu.appendChild(localItem);
  menu.appendChild(remoteItem);
  menu.appendChild(staleLegacy);
  menu.appendChild(separator);
  menu.appendChild(sshItem);
  root.appendChild(menu);

  let modalOpened = 0;
  let escapeDispatched = 0;
  const scheduled = [];
  const openedUrls = [];
  const copied = [];
  const provisioned = [];
  let resolveProvision = null;

  const buildSectionsSrc = extractFunction(LIVE_SRC, "buildHolywispEnvSections");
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
    window: {
      open: (url, target, features) => {
        openedUrls.push({ url, target, features });
      },
    },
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
      lastError: "",
      lastErrorAt: 0,
      envs: [
        {
          id: "powermouse",
          sshHost: "hw-env-powermouse",
          repo: "powermouse",
          vibeosUrl: "https://vibeos.fracit.al/env/powermouse",
        },
        {
          id: "infra-1",
          sshHost: "hw-env-infra-1",
          repo: "infra",
        },
      ],
      profiles: [
        { slug: "powermouse", toolchain: "node" },
        { slug: "vibeos", toolchain: "" },
      ],
    },
    refreshDevEnvsState: () => Promise.resolve(),
    copyTextToClipboard: (text) => {
      copied.push(text);
      return Promise.resolve(true);
    },
    destroyDevEnv: () => Promise.resolve(),
    provisionDevEnv: (slug) => {
      provisioned.push(slug);
      return new Promise((resolve) => {
        resolveProvision = resolve;
      });
    },
    openDevEnvsModal: () => {
      modalOpened += 1;
    },
    syncDevEnvsSshConfig: () => Promise.resolve(),
  };

  const api = vm.runInNewContext(
    `${buildSectionsSrc}\n${refreshSrc}\n${enhanceEnvSrc}\n${enhanceSshSrc}\n({ enhanceEnvironmentPickerMenu, enhanceOpenSshDropdown, refreshOpenSshDropdownSections })`,
    sandbox
  );

  api.enhanceEnvironmentPickerMenu();
  assert.equal(menu.querySelectorAll('[data-agy-vibeos-env-item="1"]').length, 0, "stale legacy row should be removed");
  assert.equal(menu.children.length, 5, "should insert single sections container between Remote and separator");
  assert.equal(menu.children[0], localItem);
  assert.equal(menu.children[1], remoteItem);
  const sectionsEl = menu.children[2];
  assert.equal(sectionsEl.getAttribute("data-agy-vibeos-env-sections"), "1");
  assert.equal(sectionsEl.getAttribute("data-agy-own"), "1");
  assert.equal(sectionsEl.className, "agy-env-picker-sections");
  assert.equal(menu.children[3], separator);
  assert.equal(menu.children[4], sshItem);

  const headers = sectionsEl.querySelectorAll(".agy-env-picker-section-header").map((el) => el.textContent);
  assert.deepEqual(headers, ["Running Environments", "Profiles"]);
  const manageEl = sectionsEl.querySelector('[data-testid="agy-env-picker-manage"]');
  assert.ok(manageEl, "Manage Environments... item should exist");
  assert.equal(manageEl.textContent, "Manage Environments...");
  assert.ok(!sectionsEl.textContent.includes("\u00b7"), "sections must not contain bullet dots");
  assert.ok(!sectionsEl.textContent.includes("1 active"), "sections must not contain '1 active'");

  // Clicking a running env with URL opens it; clicking its SSH button copies ssh <host> without opening URL.
  const runningItems = sectionsEl.querySelectorAll('[data-testid="agy-env-picker-running-item"]');
  assert.equal(runningItems.length, 2);
  assert.equal(runningItems[0].querySelector(".agy-env-picker-title").textContent, "powermouse");
  assert.equal(runningItems[0].querySelector(".agy-env-picker-subtitle").textContent, "hw-env-powermouse");
  const sshBtn = runningItems[0].querySelector('[data-testid="agy-env-picker-ssh-btn"]');
  assert.ok(sshBtn, "running env with URL should render SSH copy button");
  assert.equal(sshBtn.type, "button");
  const sshEv = sshBtn.dispatchEvent({ type: "click" });
  assert.equal(sshEv.defaultPrevented, true);
  assert.equal(sshEv.propagationStopped, true);
  assert.deepEqual(copied, ["ssh hw-env-powermouse"]);
  assert.equal(sshBtn.textContent, "Copied");
  assert.equal(openedUrls.length, 0, "clicking SSH button must not open env URL");

  runningItems[0].dispatchEvent({ type: "click" });
  assert.deepEqual(openedUrls, [
    {
      url: "https://vibeos.fracit.al/env/powermouse",
      target: "_blank",
      features: "noopener,noreferrer",
    },
  ]);

  // Running env without URL copies ssh <host> and shows Copied inline.
  assert.equal(runningItems[1].querySelector('[data-testid="agy-env-picker-ssh-btn"]'), null);
  runningItems[1].dispatchEvent({ type: "click" });
  assert.deepEqual(copied, ["ssh hw-env-powermouse", "ssh hw-env-infra-1"]);
  assert.equal(runningItems[1].querySelector(".agy-env-picker-subtitle").textContent, "Copied");

  // Profiles sit inside a scrollable wrapper; clicking calls provisionDevEnv(slug) and shows Starting...
  const scrollWrap = sectionsEl.querySelector(".agy-env-picker-scroll");
  assert.ok(scrollWrap, "profiles should be wrapped in .agy-env-picker-scroll");
  const profileItems = scrollWrap.querySelectorAll('[data-testid="agy-env-picker-profile-item"]');
  assert.equal(profileItems.length, 2);
  assert.equal(profileItems[0].querySelector(".agy-env-picker-title").textContent, "powermouse");
  assert.equal(profileItems[0].querySelector(".agy-env-picker-subtitle").textContent, "node");
  assert.equal(profileItems[1].querySelector(".agy-env-picker-subtitle").textContent, "Start environment");

  profileItems[0].dispatchEvent({ type: "click" });
  assert.deepEqual(provisioned, ["powermouse"]);
  assert.equal(profileItems[0].querySelector(".agy-env-picker-subtitle").textContent, "Starting...");
  resolveProvision();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(profileItems[0].querySelector(".agy-env-picker-subtitle").textContent, "node");

  // Re-running must not duplicate sections.
  api.enhanceEnvironmentPickerMenu();
  assert.equal(menu.querySelectorAll('[data-agy-vibeos-env-sections="1"]').length, 1);

  // Clicking Manage Environments... dispatches Escape and defers opening the Dev Envs modal.
  const manageEv = manageEl.dispatchEvent({ type: "click" });
  assert.equal(manageEv.defaultPrevented, true);
  assert.equal(manageEv.propagationStopped, true);
  assert.equal(escapeDispatched, 1);
  assert.equal(modalOpened, 0, "modal open should be deferred past Escape dispatch");
  const modalTimer = scheduled[scheduled.length - 1];
  modalTimer();
  assert.equal(modalOpened, 1);

  // Updating devEnvsState and calling refreshOpenSshDropdownSections updates the same container in place.
  sandbox.devEnvsState.envs = [];
  sandbox.devEnvsState.profiles = [];
  api.refreshOpenSshDropdownSections();
  assert.equal(menu.querySelectorAll('[data-agy-vibeos-env-sections="1"]').length, 1);
  assert.equal(menu.children[2], sectionsEl, "container should be updated in place");
  const empties = sectionsEl.querySelectorAll(".agy-env-picker-empty").map((el) => el.textContent);
  assert.deepEqual(empties, ["No running environments", "No profiles"]);

  // Error state exits Loading... and renders Retry button that forces a refresh.
  const forcedCalls = [];
  sandbox.refreshDevEnvsState = (opts) => {
    forcedCalls.push(opts);
    return Promise.resolve();
  };
  sandbox.devEnvsState.lastError = "ssh timed out";
  sandbox.devEnvsState.lastErrorAt = Date.now();
  sandbox.devEnvsState.loading = false;
  api.refreshOpenSshDropdownSections();
  const errRow = sectionsEl.querySelector('[data-testid="agy-env-picker-error"]');
  assert.ok(errRow, "error state should render error row");
  assert.equal(errRow.querySelector(".agy-env-picker-error-text").textContent, "ssh timed out");
  assert.equal(sectionsEl.querySelector(".agy-env-picker-empty").textContent, "Unavailable");
  const retryBtn = errRow.querySelector('[data-testid="agy-env-picker-retry"]');
  assert.ok(retryBtn, "error row should include Retry button");
  retryBtn.dispatchEvent({ type: "click" });
  assert.deepEqual(JSON.parse(JSON.stringify(forcedCalls)), [{ force: true, silent: true }]);
});

test("refreshDevEnvsState sets loaded and enforces retry cooldown on failure", async () => {
  const start = LIVE_SRC.indexOf("async function refreshDevEnvsState(");
  assert.ok(start >= 0, "missing refreshDevEnvsState");
  let depth = 0;
  let end = -1;
  for (let i = LIVE_SRC.indexOf(") {", start) + 2; i < LIVE_SRC.length; i += 1) {
    if (LIVE_SRC[i] === "{") depth += 1;
    else if (LIVE_SRC[i] === "}" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  assert.ok(end > start, "unbalanced braces in refreshDevEnvsState");
  const fnSrc = LIVE_SRC.slice(start, end);

  let fetchCalls = 0;
  const state = {
    envs: [],
    profiles: [],
    sshConfigPath: "",
    loading: false,
    loaded: false,
    lastError: "",
    lastErrorAt: 0,
    busyAction: "",
    feedback: "",
    feedbackError: false,
  };
  const sandbox = {
    DEV_ENVS_RETRY_COOLDOWN_MS: 15_000,
    devEnvsState: state,
    devEnvsInitialFetchStarted: false,
    personaApiFetch: async () => {
      fetchCalls += 1;
      throw new Error("holywisp unavailable");
    },
    renderDevEnvsModalBody: () => {},
    updateDevEnvsTriggerBadge: () => {},
    refreshOpenSshDropdownSections: () => {},
  };
  const refreshDevEnvsState = vm.runInNewContext(`${fnSrc}\nrefreshDevEnvsState`, sandbox);

  await refreshDevEnvsState({ silent: true });
  assert.equal(fetchCalls, 1);
  assert.equal(state.loaded, true, "failed fetch must mark loaded=true to exit Loading...");
  assert.equal(state.loading, false);
  assert.equal(state.lastError, "holywisp unavailable");
  assert.ok(state.lastErrorAt > 0);

  // Silent retry inside cooldown must be skipped.
  await refreshDevEnvsState({ silent: true });
  assert.equal(fetchCalls, 1, "silent retry inside cooldown should be skipped");

  // Forced retry bypasses cooldown.
  await refreshDevEnvsState({ force: true, silent: true });
  assert.equal(fetchCalls, 2, "forced retry must bypass cooldown");
});

test("enhanceOpenSshDropdown does not inject into Open SSH Host modal dialog or portal backdrop", () => {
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
        const mChild = p.match(/^\[([^=\]]+)\]\s*>\s*([a-z0-9_-]+)$/i);
        if (mChild) {
          const [, parentAttr, childTag] = mChild;
          if (
            this.tagName.toLowerCase() === childTag.toLowerCase() &&
            this.parentElement &&
            this.parentElement.attrs.has(parentAttr)
          ) {
            return true;
          }
          continue;
        }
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

  const runWithRoot = (root) => {
    const buildSectionsSrc = extractFunction(LIVE_SRC, "buildHolywispEnvSections");
    const enhanceEnvSrc = extractFunction(LIVE_SRC, "enhanceEnvironmentPickerMenu");
    const enhanceSrc = extractFunction(LIVE_SRC, "enhanceOpenSshDropdown");
    const refreshSrc = extractFunction(LIVE_SRC, "refreshOpenSshDropdownSections");
    const sandbox = {
      HTMLElement: FakeHTMLElement,
      KeyboardEvent: class KeyboardEvent {},
      document: {
        createElement: (tag) => new FakeHTMLElement(tag),
        querySelectorAll: (sel) => root.querySelectorAll(sel),
        dispatchEvent: () => {},
      },
      window: { open: () => {} },
      setTimeout: () => 1,
      DEV_ENVS_MODAL_BACKDROP_ID: "agy-dev-envs-backdrop",
      MENU_ID: "agy-account-menu",
      devEnvsInitialFetchStarted: true,
      devEnvsState: {
        loaded: true,
        loading: false,
        lastError: "",
        lastErrorAt: 0,
        envs: [{ id: "infra-1", sshHost: "hw-env-infra-1", repo: "infra" }],
        profiles: [{ slug: "infra" }],
      },
      refreshDevEnvsState: () => Promise.resolve(),
      copyTextToClipboard: () => Promise.resolve(),
      destroyDevEnv: () => Promise.resolve(),
      provisionDevEnv: () => Promise.resolve(),
      openDevEnvsModal: () => {},
      syncDevEnvsSshConfig: () => Promise.resolve(),
    };
    const api = vm.runInNewContext(
      `${buildSectionsSrc}\n${refreshSrc}\n${enhanceEnvSrc}\n${enhanceSrc}\n({ enhanceOpenSshDropdown })`,
      sandbox
    );
    api.enhanceOpenSshDropdown();
    return root.querySelectorAll('[data-agy-ssh-dev-envs="1"]');
  };

  // Case 1: Base UI portal backdrop wrapping a role="dialog" modal card.
  {
    const root = new FakeHTMLElement("BODY");
    const portal = new FakeHTMLElement("DIV", { "data-base-ui-portal": "" });
    const backdrop = new FakeHTMLElement("DIV");
    const dialog = new FakeHTMLElement("DIV", { role: "dialog" });
    const groupLabel = new FakeHTMLElement("DIV", { "data-testid": "ssh-connect-host-group-label" });
    groupLabel.textContent = "Recent";
    const hostOpt = new FakeHTMLElement("DIV", { "data-testid": "ssh-connect-host-option" });
    hostOpt.textContent = "devbox";
    dialog.appendChild(groupLabel);
    dialog.appendChild(hostOpt);
    backdrop.appendChild(dialog);
    portal.appendChild(backdrop);
    root.appendChild(portal);

    assert.equal(runWithRoot(root).length, 0, "must not inject into role=dialog modal or its portal backdrop");
  }

  // Case 2: Portal backdrop containing a [data-modal-shell] sibling without role="dialog" on an ancestor of the row.
  {
    const root = new FakeHTMLElement("BODY");
    const portal = new FakeHTMLElement("DIV", { "data-base-ui-portal": "" });
    const backdrop = new FakeHTMLElement("DIV");
    const shell = new FakeHTMLElement("DIV", { "data-modal-shell": "" });
    const hostOpt = new FakeHTMLElement("DIV", { "data-testid": "ssh-connect-host-option" });
    hostOpt.textContent = "devbox";
    const searchEl = new FakeHTMLElement("INPUT", { "data-testid": "project-selector-ssh-host-search" });
    backdrop.appendChild(shell);
    backdrop.appendChild(hostOpt);
    backdrop.appendChild(searchEl);
    portal.appendChild(backdrop);
    root.appendChild(portal);

    assert.equal(
      runWithRoot(root).length,
      0,
      "must not inject into a portal backdrop that contains a [data-modal-shell]"
    );
  }
});
