import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(ROOT, "patches", "antigravity", "accountProxy.js");
const LIVE_JS_PATH = path.join(ROOT, "patches", "antigravity", "live.js");
const LIVE_CSS_PATH = path.join(ROOT, "patches", "antigravity", "live.css");

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  isValidJohnBookConvId,
  resolveJohnBookPath,
} = require(ACCOUNT_PROXY_PATH);

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    json() {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    },
  };
}

function makeMockReq(method, url, bodyObj = null) {
  const buf = bodyObj == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = bodyObj == null ? {} : { "content-type": "application/json" };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function createTempBrainDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-john-book-test-"));
}

test("convId validation strictly rejects path traversal and malformed IDs", async () => {
  const brainDir = createTempBrainDir();
  try {
    const mgr = new AccountProxyManager();
    mgr.brainDir = brainDir;

    const badIds = [
      "../etc/passwd",
      "..",
      "a",
      "abc",
      "foo/bar",
      "foo\\bar",
      "conv..id",
      "conv id",
      "conv%2fid",
      "a".repeat(81),
    ];

    for (const bad of badIds) {
      assert.equal(isValidJohnBookConvId(bad), false, `expected invalid convId: ${bad}`);
      assert.equal(resolveJohnBookPath(brainDir, bad), null, `expected null path for: ${bad}`);

      const getRes = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("GET", `/_agy/john-book?convId=${encodeURIComponent(bad)}`),
        getRes
      );
      assert.equal(getRes.statusCode, 400, `GET should reject ${bad}`);
      assert.equal(getRes.json().ok, false);

      const postRes = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("POST", "/_agy/john-book", { convId: bad, entry: { kind: "john", text: "nope" } }),
        postRes
      );
      assert.equal(postRes.statusCode, 400, `POST should reject ${bad}`);
      assert.equal(postRes.json().ok, false);
    }

    assert.equal(isValidJohnBookConvId("33d632e5-6f6a-47e6-bc96-3df3acdb10c2"), true);
    assert.equal(isValidJohnBookConvId("session_01-alpha"), true);
  } finally {
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test("GET /_agy/john-book reads by convId and falls back to most recently modified book", async () => {
  const brainDir = createTempBrainDir();
  try {
    const mgr = new AccountProxyManager();
    mgr.brainDir = brainDir;

    // Empty brainDir with omitted convId
    const resEmpty = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/john-book"), resEmpty);
    assert.equal(resEmpty.statusCode, 200);
    assert.deepEqual(resEmpty.json(), { ok: true, convId: null, exists: false, data: null });

    // Non-existent specific convId
    const resMissing = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("GET", "/_agy/john-book?convId=conv_missing_1"),
      resMissing
    );
    assert.equal(resMissing.statusCode, 200);
    assert.deepEqual(resMissing.json(), { ok: true, convId: "conv_missing_1", exists: false, data: null });

    // Write two books with distinct mtimes
    const dirOld = path.join(brainDir, "conv_older_001");
    const dirNew = path.join(brainDir, "conv_newer_002");
    fs.mkdirSync(dirOld, { recursive: true });
    fs.mkdirSync(dirNew, { recursive: true });
    const oldFile = path.join(dirOld, "john-book.json");
    const newFile = path.join(dirNew, "john-book.json");
    fs.writeFileSync(
      oldFile,
      JSON.stringify({ title: "Older Book", round: 2, activeHolder: "dre", entries: [] })
    );
    fs.writeFileSync(
      newFile,
      JSON.stringify({
        title: "Newer Book",
        topic: "vibeDOS",
        round: 4,
        activeHolder: "dre",
        targetBar: { label: "vibeDOS 6 GHz / 600+ MIPS", current: "5.9 GHz", target: "6.0 GHz", status: "proud" },
        entries: [{ id: "e1", round: 4, seat: "dre", text: "zero-copy scanout", kind: "john" }],
      })
    );
    const tOld = new Date("2026-12-19T10:00:00Z");
    const tNew = new Date("2026-12-19T12:00:00Z");
    fs.utimesSync(oldFile, tOld, tOld);
    fs.utimesSync(newFile, tNew, tNew);

    // Explicit convId lookup
    const resOld = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("GET", "/_agy/john-book?convId=conv_older_001"),
      resOld
    );
    assert.equal(resOld.statusCode, 200);
    const oldJson = resOld.json();
    assert.equal(oldJson.ok, true);
    assert.equal(oldJson.convId, "conv_older_001");
    assert.equal(oldJson.exists, true);
    assert.equal(oldJson.data.title, "Older Book");

    // Omitted convId selects most recently modified
    const resLatest = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/john-book"), resLatest);
    assert.equal(resLatest.statusCode, 200);
    const latestJson = resLatest.json();
    assert.equal(latestJson.ok, true);
    assert.equal(latestJson.convId, "conv_newer_002");
    assert.equal(latestJson.exists, true);
    assert.equal(latestJson.data.title, "Newer Book");
    assert.equal(latestJson.data.targetBar.status, "proud");
    assert.equal(latestJson.data.entries.length, 1);
  } finally {
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test("POST /_agy/john-book appends entries, updates state, crowns entries, and writes atomically with mode 0600", async () => {
  const brainDir = createTempBrainDir();
  try {
    const mgr = new AccountProxyManager();
    mgr.brainDir = brainDir;
    const convId = "sess_vibedos_2026";

    // 1. Append a john and update metadata + targetBar + seats
    const res1 = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/john-book", {
        convId,
        title: "vibeDOS Speed Sesh",
        topic: "6 GHz / 600+ MIPS",
        round: 3,
        activeHolder: "dre",
        targetBar: {
          label: "vibeDOS 6 GHz / 600+ MIPS",
          current: "420 MIPS",
          target: "600+ MIPS",
          status: "grinding",
        },
        seats: [
          { name: "dre", role: "Note-taker & dispatcher", icon: "[D]" },
          { name: "kernel", role: "KVM / NPT", icon: "[K]" },
        ],
        entry: {
          id: "entry-1",
          kind: "john",
          seat: "dre",
          title: "Persistent 2 MiB NPT hugepages",
          text: "Pinned 2 MiB hugepages cut EPT walks by 40%.",
        },
      }),
      res1
    );
    assert.equal(res1.statusCode, 200);
    const body1 = res1.json();
    assert.equal(body1.ok, true);
    assert.equal(body1.exists, true);
    assert.equal(body1.data.round, 3);
    assert.equal(body1.data.activeHolder, "dre");
    assert.equal(body1.data.targetBar.status, "grinding");
    assert.equal(body1.data.entries.length, 1);
    assert.equal(body1.data.entries[0].id, "entry-1");
    assert.equal(body1.data.entries[0].kind, "john");

    // Verify file mode 0600 and no leftover tmp files
    const targetFile = path.join(brainDir, convId, "john-book.json");
    const st = fs.statSync(targetFile);
    if (process.platform !== "win32") assert.equal(st.mode & 0o777, 0o600, "john-book.json must be written with mode 0600");
    const dirFiles = fs.readdirSync(path.join(brainDir, convId));
    assert.deepEqual(dirFiles, ["john-book.json"]);

    // 2. Append a dispatch and a dispatchedBuilder, update targetBar to proud
    const res2 = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/john-book", {
        convId,
        round: 4,
        activeHolder: "kernel",
        targetBar: { current: "640 MIPS", status: "proud" },
        dispatchedBuilder: {
          name: "vram-scanout-builder",
          johnTitle: "Zero-copy dirty-page VRAM scanout",
          status: "working",
          model: "gemini-4-neon-medium",
        },
        entry: {
          kind: "dispatch",
          seat: "dre",
          text: "Shot out vram-scanout-builder for zero-copy VRAM scanout.",
        },
      }),
      res2
    );
    assert.equal(res2.statusCode, 200);
    const body2 = res2.json();
    assert.equal(body2.data.round, 4);
    assert.equal(body2.data.activeHolder, "kernel");
    assert.equal(body2.data.targetBar.label, "vibeDOS 6 GHz / 600+ MIPS");
    assert.equal(body2.data.targetBar.current, "640 MIPS");
    assert.equal(body2.data.targetBar.status, "proud");
    assert.equal(body2.data.entries.length, 2);
    assert.equal(body2.data.entries[1].kind, "dispatch");
    assert.equal(body2.data.dispatchedBuilders.length, 1);
    assert.equal(body2.data.dispatchedBuilders[0].name, "vram-scanout-builder");

    // 3. Crown entry-1 as john-of-all-johns
    const resCrown = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/john-book", {
        convId,
        action: "crown",
        entryId: "entry-1",
      }),
      resCrown
    );
    assert.equal(resCrown.statusCode, 200);
    const bodyCrown = resCrown.json();
    assert.equal(bodyCrown.data.entries[0].kind, "john-of-all-johns");

    // 4. Crowning unknown entryId returns 404; invalid kind returns 400
    const resMissingEntry = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/john-book", {
        convId,
        action: "crown",
        entryId: "does-not-exist",
      }),
      resMissingEntry
    );
    assert.equal(resMissingEntry.statusCode, 404);

    const resBadKind = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/john-book", {
        convId,
        entry: { kind: "bogus", text: "nope" },
      }),
      resBadKind
    );
    assert.equal(resBadKind.statusCode, 400);
  } finally {
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test("live.js and live.css remove custom John Book overlay/panel hacks while styling native sidecar://john-book links", () => {
  const jsSrc = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const cssSrc = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  // Custom overlay/panel, layout hack, inline click hijacker, Alt+J handler, and floating chrome must NOT exist
  assert.doesNotMatch(jsSrc, /agy-john-book-btn/);
  assert.doesNotMatch(cssSrc, /agy-john-book-btn/);
  assert.doesNotMatch(jsSrc, /agy-john-book-panel/);
  assert.doesNotMatch(cssSrc, /#agy-john-book-panel/);
  assert.doesNotMatch(jsSrc, /createJohnBookPanelController/);
  assert.doesNotMatch(jsSrc, /onJohnBookInlineClick/);
  assert.doesNotMatch(jsSrc, /__agyJohnBook/);
  assert.doesNotMatch(jsSrc, /johnBookController/);
  assert.doesNotMatch(jsSrc, /agyJbOpen|data-agy-jb-open/);
  assert.doesNotMatch(cssSrc, /data-agy-jb-open/);
  assert.doesNotMatch(cssSrc, /\.agy-jb-/);
  assert.doesNotMatch(
    jsSrc,
    /ev\.altKey && !ev\.ctrlKey && !ev\.metaKey && String\(ev\.key \|\| ""\)\.toLowerCase\(\) === "j"/
  );

  // Native sidecar://john-book links keep bare link styling + ::before joint SVG icon
  assert.match(cssSrc, /a\[href\^="sidecar:\/\/john-book"\]\s*\{/);
  assert.match(cssSrc, /a\[href\^="sidecar:\/\/john-book"\]::before\s*\{/);
  assert.match(cssSrc, /background-image:\s*url\("data:image\/(?:png;base64|svg\+xml),/);
  assert.match(cssSrc, /a\[href\^="sidecar:\/\/john-book"\]:hover\s*\{/);
  assert.match(cssSrc, /a\[href\^="sidecar:\/\/john-book"\]:focus-visible\s*\{/);
});

test("enhanceBluntRotationSlashItems marks /blunt-rotation slash items and live.css wires [data-agy-blunt-slash='1']", () => {
  const jsSrc = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const cssSrc = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  // CSS wiring for /blunt-rotation slash items and bare sidecar://john-book link
  assert.match(cssSrc, /\[data-agy-blunt-slash="1"\]\s*\{/);
  assert.match(cssSrc, /\[data-agy-blunt-slash="1"\]::before\s*\{[^}]*background-image:\s*url\("data:image\/(?:png;base64|svg\+xml),/s);
  assert.match(cssSrc, /\[data-agy-blunt-slash="1"\]:hover/);
  assert.match(cssSrc, /\[data-agy-blunt-slash="1"\]\[aria-selected="true"\]/);
  assert.match(cssSrc, /a\[href\^="sidecar:\/\/john-book"\]\s*\{[^}]*border:\s*none;[^}]*background:\s*transparent !important;/s);

  // JS wiring: enhancer exists and is guarded by slash/listbox/option presence
  assert.match(jsSrc, /function enhanceBluntRotationSlashItems\(root = document\)/);
  assert.match(jsSrc, /SLASH_MENU_CONTAINER_SELECTOR/);
  assert.match(jsSrc, /enhanceBluntRotationSlashItems\(target\)/);

  // Extract and execute the slash-item enhancer block against lightweight mock DOM nodes
  const startIdx = jsSrc.indexOf("// ---- /blunt-rotation Slash-Command Menu Enhancer ----");
  const endIdx = jsSrc.indexOf("// ---- Formatting & Avatar Helpers ----");
  assert.ok(startIdx !== -1 && endIdx > startIdx, "failed to locate slash enhancer block in live.js");

  const blockSrc = jsSrc.slice(startIdx, endIdx);
  const sandbox = {
    MENU_ID: "agy-account-menu",
    ACCOUNTS_VIEW_ID: "agy-settings-accounts-view",
    MODS_VIEW_ID: "agy-settings-mods-view",
    document: null,
  };
  vm.runInNewContext(`${blockSrc}\nthis.enhanceBluntRotationSlashItems = enhanceBluntRotationSlashItems;`, sandbox);
  const { enhanceBluntRotationSlashItems } = sandbox;
  assert.equal(typeof enhanceBluntRotationSlashItems, "function");

  function makeEl({ tagName = "DIV", role = null, text = "", children = [], closestMatch = null } = {}) {
    const attrs = new Map();
    if (role) attrs.set("role", role);
    return {
      nodeType: 1,
      tagName,
      textContent: text,
      children,
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      closest(sel) {
        return closestMatch && sel.includes(closestMatch) ? {} : null;
      },
      matches(sel) {
        if (role && sel.includes(`[role="${role}"]`)) return true;
        return false;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (nodes) => {
          for (const child of nodes) {
            const childRole = child.getAttribute("role");
            if (
              (childRole && sel.includes(`[role="${childRole}"]`)) ||
              (sel.includes("button") && child.tagName === "BUTTON") ||
              (sel.includes("li") && child.tagName === "LI")
            ) {
              out.push(child);
            }
            if (child.children && child.children.length > 0) walk(child.children);
          }
        };
        walk(this.children);
        return out;
      },
    };
  }

  const optSlash = makeEl({ role: "option", text: "/blunt-rotation  Start a blunt rotation" });
  const optAdjacentSpans = makeEl({ role: "option", text: "/blunt-rotationStart a session" });
  const optBareName = makeEl({ role: "option", text: "blunt-rotation" });
  const optOther = makeEl({ role: "option", text: "/swarm  Launch a swarm" });
  const optSimilar = makeEl({ role: "option", text: "/blunt-rotation-extra" });
  const optFilePath = makeEl({ role: "option", text: "skills/blunt-rotation/SKILL.md" });

  const listbox = makeEl({
    role: "listbox",
    children: [optSlash, optAdjacentSpans, optBareName, optOther, optSimilar, optFilePath],
  });
  const docRoot = makeEl({ children: [listbox] });

  const marked = enhanceBluntRotationSlashItems(docRoot);
  assert.equal(marked, 3);
  assert.equal(optSlash.getAttribute("data-agy-blunt-slash"), "1");
  assert.equal(optAdjacentSpans.getAttribute("data-agy-blunt-slash"), "1");
  assert.equal(optBareName.getAttribute("data-agy-blunt-slash"), "1");
  assert.equal(optOther.getAttribute("data-agy-blunt-slash"), null);
  assert.equal(optSimilar.getAttribute("data-agy-blunt-slash"), null);
  assert.equal(optFilePath.getAttribute("data-agy-blunt-slash"), null);

  // Recycled DOM option changing to another command removes the attribute
  optSlash.textContent = "/swarm";
  assert.equal(enhanceBluntRotationSlashItems(listbox), 0);
  assert.equal(optSlash.getAttribute("data-agy-blunt-slash"), null);

  // Empty root without menu/listbox returns 0
  assert.equal(enhanceBluntRotationSlashItems(makeEl({ children: [] })), 0);
});

test("pane-titlebar-toolbar stays right-aligned when breadcrumb is absent and re-syncs clearance after Usage toggle insert", () => {
  const cssSrc = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  const jsSrc = fs.readFileSync(LIVE_JS_PATH, "utf8");

  assert.match(
    cssSrc,
    /\[data-testid="pane-titlebar-toolbar"\],\s*\[class\*="container\/titlebar"\]\s*>\s*:has\(>\s*\[data-testid="pane-titlebar-toolbar"\]\):not\(:has\(nav\[aria-label="Breadcrumb"\]\)\)\s*\{[^}]*margin-left:\s*auto\s*!important;[^}]*justify-self:\s*end\s*!important;[^}]*flex-shrink:\s*0\s*!important;/s
  );
  assert.match(
    jsSrc,
    /targetBtn\.parentElement\.insertBefore\(btn,\s*targetBtn\);[\s\S]{0,420}window\.dispatchEvent\(new Event\("resize"\)\);/
  );
  assert.match(
    cssSrc,
    /\[data-agy-usage-cluster="1"\]\s*\{[^}]*display:\s*flex\s*!important;[^}]*flex-wrap:\s*nowrap\s*!important;[^}]*width:\s*auto\s*!important;[^}]*overflow:\s*visible\s*!important;/s
  );
  assert.match(
    cssSrc,
    /\[data-agy-usage-cluster="1"\]\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0\s*!important;/s
  );
});

test("ensureRightSidebarUsageUi keeps adjacent sidebar/Hotbox button unclipped and re-syncs clearance when sidebar opens", () => {
  const jsSrc = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const startIdx = jsSrc.indexOf('  const SIDEBAR_USAGE_STORAGE_KEY = "agy-sidebar-usage-open";');
  const endIdx = jsSrc.indexOf("  function enhanceOpenUsagePopup()", startIdx);
  assert.ok(startIdx >= 0 && endIdx > startIdx, "expected right-sidebar usage UI block in live.js");
  const blockSrc = jsSrc.slice(startIdx, endIdx);

  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const children = [];
    const node = {
      tagName: tag.toUpperCase(),
      id: opts.id || "",
      className: opts.className || "",
      textContent: opts.text || "",
      parentElement: null,
      children,
      isConnected: opts.isConnected !== false,
      get childElementCount() {
        return children.length;
      },
      _rect: opts.rect || { top: 8, bottom: 36, left: 0, right: 0, width: 0, height: 0 },
      getBoundingClientRect() {
        return this._rect;
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      addEventListener() {},
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel.includes('[data-agy-right-cluster-clear="1"]') && cur.getAttribute("data-agy-right-cluster-clear") === "1") {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) {
        if (sel === "button") {
          for (const ch of children) {
            if (ch.tagName === "BUTTON") return ch;
          }
        }
        return null;
      },
      insertBefore(newChild, refChild) {
        newChild.parentElement = this;
        newChild.isConnected = true;
        const idx = children.indexOf(refChild);
        if (idx >= 0) children.splice(idx, 0, newChild);
        else children.push(newChild);
        return newChild;
      },
      appendChild(child) {
        child.parentElement = this;
        child.isConnected = true;
        children.push(child);
        return child;
      },
    };
    return node;
  };

  const rightCluster = makeNode("div", {
    className: "absolute right-0 top-0 flex",
    rect: { top: 8, bottom: 36, left: 1200, right: 1280, width: 80, height: 28 },
  });
  const sidebarToggleBtn = makeNode("button", {
    attrs: { "aria-label": "Toggle Right Panel" },
    rect: { top: 8, bottom: 36, left: 1244, right: 1276, width: 32, height: 28 },
  });
  rightCluster.appendChild(sidebarToggleBtn);

  let titlebar = makeNode("div", {
    className: "flex items-center container/titlebar",
    rect: { top: 8, bottom: 40, left: 260, right: 1280, width: 1020, height: 32 },
  });
  let toolbar = makeNode("div", {
    attrs: { "data-testid": "pane-titlebar-toolbar" },
    rect: { top: 8, bottom: 36, left: 1120, right: 1240, width: 120, height: 28 },
  });
  titlebar.appendChild(toolbar);

  let resizeCount = 0;
  let rightClusterW = "";
  const storage = new Map();
  const sandbox = {
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    enhanceOpenUsagePopup() {},
    refreshUsage: null,
    window: {
      innerWidth: 1280,
      dispatchEvent(ev) {
        if (ev && ev.type === "resize") resizeCount += 1;
      },
    },
    document: {
      body: {},
      documentElement: {
        style: {
          getPropertyValue: (k) => (k === "--agy-right-cluster-w" ? rightClusterW : ""),
        },
      },
      createElement: (tag) => makeNode(tag),
      getElementById(id) {
        for (const ch of rightCluster.children) {
          if (ch.id === id) return ch;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel === "button") return rightCluster.children.filter((c) => c.tagName === "BUTTON");
        if (sel.includes("right-0")) return [rightCluster];
        if (sel.includes("container/titlebar")) return [titlebar, toolbar];
        return [];
      },
    },
  };

  vm.runInNewContext(
    `${blockSrc}\nthis.ensureRightSidebarUsageUi = ensureRightSidebarUsageUi;\nthis.setSidebarUsageOpen = setSidebarUsageOpen;\nthis.syncUsageRightClusterClearance = syncUsageRightClusterClearance;`,
    sandbox
  );

  // 1. Initial mount inserts Usage toggle, marks cluster unclipped, and dispatches resize.
  sandbox.ensureRightSidebarUsageUi();
  assert.equal(rightCluster.getAttribute("data-agy-usage-cluster"), "1");
  assert.equal(rightCluster.children.length, 2);
  assert.equal(rightCluster.children[0].id, "agy-sidebar-usage-toggle-btn");
  assert.equal(rightCluster.children[1], sidebarToggleBtn);
  assert.equal(resizeCount, 1);

  // Simulate tabStrip stamping clearance after the resize event.
  rightClusterW = "88px";
  titlebar.setAttribute("data-agy-right-cluster-clear", "1");

  // 2. Subsequent sweep with cleared titlebar records clean signature and does not spam resize.
  sandbox.ensureRightSidebarUsageUi();
  const afterStableCount = resizeCount;
  sandbox.ensureRightSidebarUsageUi();
  assert.equal(resizeCount, afterStableCount);

  // 3. Opening the sidebar remounts titlebar without data-agy-right-cluster-clear="1";
  //    ensureRightSidebarUsageUi detects the collision and dispatches resize immediately.
  titlebar = makeNode("div", {
    className: "flex items-center container/titlebar",
    rect: { top: 8, bottom: 40, left: 260, right: 1280, width: 1020, height: 32 },
  });
  toolbar = makeNode("div", {
    attrs: { "data-testid": "pane-titlebar-toolbar" },
    rect: { top: 8, bottom: 36, left: 1160, right: 1278, width: 118, height: 28 },
  });
  titlebar.appendChild(toolbar);

  sandbox.ensureRightSidebarUsageUi();
  assert.equal(resizeCount, afterStableCount + 1);

  // Repeating sweep while still uncleared does not infinite-loop.
  sandbox.ensureRightSidebarUsageUi();
  assert.equal(resizeCount, afterStableCount + 1);

  // Once tabStrip stamps clearance again, resolving the collision does not fire an extra resize.
  titlebar.setAttribute("data-agy-right-cluster-clear", "1");
  sandbox.ensureRightSidebarUsageUi();
  assert.equal(resizeCount, afterStableCount + 1);

  // 4. Toggling Usage open/closed forces a clearance re-sync.
  sandbox.setSidebarUsageOpen(true);
  assert.equal(resizeCount, afterStableCount + 2);
});

function loadJohnBookSidecarHelpers({ nowFn = () => Date.now(), fsOverrides = {} } = {}) {
  const mainPath = path.join(ROOT, "plugins", "john-book", "sidecars", "john_book", "main.mjs");
  const src = fs.readFileSync(mainPath, "utf8");

  const extractFn = (name) => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Could not find function ${name} in main.mjs`);
    let depth = 0;
    let bodyStart = src.indexOf("{", start);
    assert.ok(bodyStart >= 0, `Could not find body for ${name}`);
    for (let i = bodyStart; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(`Unclosed function ${name}`);
  };

  const { StringDecoder } = require("node:string_decoder");
  const snippet = [
    "const CONV_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;",
    "const MAX_TRANSCRIPT_CACHE = 256;",
    "const TRANSCRIPT_CHUNK_BYTES = 512 * 1024;",
    "const MAX_TRANSCRIPT_STEPS = 300;",
    "const RECENT_BOOK_CACHE_TTL_MS = 15_000;",
    "const transcriptCache = new Map();",
    "const recentBookConvCache = new Map();",
    extractFn("safeReaddir"),
    extractFn("isWithinDir"),
    extractFn("isWithinBrain"),
    extractFn("findMostRecentBookConvId"),
    extractFn("capTranscriptSteps"),
    extractFn("readTranscriptStats"),
    "this.readTranscriptStats = readTranscriptStats;",
    "this.findMostRecentBookConvId = findMostRecentBookConvId;",
    "this.transcriptCache = transcriptCache;",
    "this.recentBookConvCache = recentBookConvCache;",
  ].join("\n\n");

  const sandbox = {
    Buffer,
    StringDecoder,
    Date: Object.assign(
      class MockDate extends Date {
        static now() {
          return nowFn();
        }
        static parse(s) {
          return Date.parse(s);
        }
      },
      { parse: Date.parse, now: nowFn }
    ),
    join: path.join,
    sep: path.sep,
    statSync: fsOverrides.statSync || fs.statSync,
    openSync: fsOverrides.openSync || fs.openSync,
    readSync: fsOverrides.readSync || fs.readSync,
    closeSync: fsOverrides.closeSync || fs.closeSync,
    readdirSync: fsOverrides.readdirSync || fs.readdirSync,
    realpathSync: fsOverrides.realpathSync || fs.realpathSync,
  };

  vm.runInNewContext(snippet, sandbox);
  return sandbox;
}

test("readTranscriptStats reads incrementally on append, handles partial lines, and pre-filters", () => {
  const dir = createTempBrainDir();
  try {
    const file = path.join(dir, "transcript.jsonl");
    let readCalls = 0;
    const helpers = loadJohnBookSidecarHelpers({
      fsOverrides: {
        readSync: (...args) => {
          readCalls += 1;
          return fs.readSync(...args);
        },
      },
    });

    const line1 = JSON.stringify({
      created_at: "2026-12-26T10:00:00.000Z",
      input_tokens: 100,
      output_tokens: 20,
      cache_read_tokens: 50,
    });
    const irrelevant = JSON.stringify({ type: "meta", note: "skip me", payload: "x".repeat(200) });
    const line2Full = JSON.stringify({
      created_at: "2026-12-26T10:05:00.000Z",
      input_tokens: 300,
      output_tokens: 40,
      cache_read_tokens: 10,
    });
    const splitAt = Math.floor(line2Full.length / 2);

    fs.writeFileSync(file, `${line1}\n${irrelevant}\n${line2Full.slice(0, splitAt)}`);
    const r1 = helpers.readTranscriptStats(file);
    assert.equal(r1.inputTokens, 100);
    assert.equal(r1.outputTokens, 20);
    assert.equal(r1.cacheReadTokens, 50);
    assert.equal(r1.firstTsMs, Date.parse("2026-12-26T10:00:00.000Z"));
    assert.equal(r1.lastTsMs, Date.parse("2026-12-26T10:00:00.000Z"));
    assert.equal(r1.steps.length, 1);
    assert.equal(r1.remainder, line2Full.slice(0, splitAt));
    assert.equal(readCalls, 1);

    // Calling again with unchanged stat returns cached entry with zero reads.
    const r1Cached = helpers.readTranscriptStats(file);
    assert.equal(r1Cached, r1);
    assert.equal(readCalls, 1);

    // Append remainder of line2 plus line3.
    const line3 = JSON.stringify({
      created_at: "2026-12-26T10:06:00.000Z",
      input_tokens: 50,
      output_tokens: 5,
    });
    const future = new Date(Date.now() + 2000);
    fs.appendFileSync(file, `${line2Full.slice(splitAt)}\n${line3}\n`);
    fs.utimesSync(file, future, future);

    const r2 = helpers.readTranscriptStats(file);
    assert.equal(r2.inputTokens, 450);
    assert.equal(r2.outputTokens, 65);
    assert.equal(r2.cacheReadTokens, 60);
    assert.equal(r2.firstTsMs, Date.parse("2026-12-26T10:00:00.000Z"));
    assert.equal(r2.lastTsMs, Date.parse("2026-12-26T10:06:00.000Z"));
    assert.equal(r2.steps.length, 3);
    assert.equal(r2.remainder, "");
    assert.equal(readCalls, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readTranscriptStats resets totals and offset when file is truncated", () => {
  const dir = createTempBrainDir();
  try {
    const file = path.join(dir, "transcript.jsonl");
    const helpers = loadJohnBookSidecarHelpers();

    const bigLines = [];
    for (let i = 0; i < 10; i += 1) {
      bigLines.push(
        JSON.stringify({
          created_at: `2026-12-26T11:0${i}:00.000Z`,
          input_tokens: 1000,
          output_tokens: 100,
          cache_read_tokens: 50,
        })
      );
    }
    fs.writeFileSync(file, bigLines.join("\n") + "\n");
    const r1 = helpers.readTranscriptStats(file);
    assert.equal(r1.inputTokens, 10_000);
    assert.equal(r1.outputTokens, 1_000);
    assert.equal(r1.cacheReadTokens, 500);
    assert.equal(r1.steps.length, 10);

    // Truncate and replace with a single smaller entry.
    const small =
      JSON.stringify({
        created_at: "2026-12-26T12:00:00.000Z",
        input_tokens: 77,
        output_tokens: 3,
        cache_read_tokens: 2,
      }) + "\n";
    fs.writeFileSync(file, small);
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(file, future, future);

    const r2 = helpers.readTranscriptStats(file);
    assert.equal(r2.inputTokens, 77);
    assert.equal(r2.outputTokens, 3);
    assert.equal(r2.cacheReadTokens, 2);
    assert.equal(r2.firstTsMs, Date.parse("2026-12-26T12:00:00.000Z"));
    assert.equal(r2.lastTsMs, Date.parse("2026-12-26T12:00:00.000Z"));
    assert.equal(r2.steps.length, 1);
    assert.equal(r2.offset, Buffer.byteLength(small, "utf8"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readTranscriptStats caps steps to at most 300 entries while preserving token totals", () => {
  const dir = createTempBrainDir();
  try {
    const file = path.join(dir, "transcript.jsonl");
    const helpers = loadJohnBookSidecarHelpers();

    const baseMs = Date.parse("2026-12-26T00:00:00.000Z");
    const lines = [];
    const totalSteps = 1200;
    for (let i = 0; i < totalSteps; i += 1) {
      lines.push(
        JSON.stringify({
          created_at: new Date(baseMs + i * 1000).toISOString(),
          input_tokens: 10,
          output_tokens: 5,
        })
      );
    }
    fs.writeFileSync(file, lines.join("\n") + "\n");
    const stats = helpers.readTranscriptStats(file);
    assert.equal(stats.inputTokens, totalSteps * 10);
    assert.equal(stats.outputTokens, totalSteps * 5);
    assert.ok(stats.steps.length <= 300, `expected <= 300 steps, got ${stats.steps.length}`);
    const summedStepTokens = stats.steps.reduce((acc, s) => acc + s.tokens, 0);
    assert.equal(summedStepTokens, totalSteps * 15);
    assert.equal(stats.firstTsMs, baseMs);
    assert.equal(stats.lastTsMs, baseMs + (totalSteps - 1) * 1000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findMostRecentBookConvId caches result for 15000ms", () => {
  const appData = createTempBrainDir();
  try {
    const brainDir = path.join(appData, "brain");
    const convA = path.join(brainDir, "conv_alpha_01");
    const convB = path.join(brainDir, "conv_beta_02");
    fs.mkdirSync(convA, { recursive: true });
    fs.mkdirSync(convB, { recursive: true });
    const bookA = path.join(convA, "john-book.json");
    const bookB = path.join(convB, "john-book.json");
    fs.writeFileSync(bookA, "{}");
    const t1 = new Date("2026-12-26T10:00:00Z");
    fs.utimesSync(bookA, t1, t1);

    let nowMs = 1_000_000;
    let readdirCalls = 0;
    const helpers = loadJohnBookSidecarHelpers({
      nowFn: () => nowMs,
      fsOverrides: {
        readdirSync: (...args) => {
          readdirCalls += 1;
          return fs.readdirSync(...args);
        },
      },
    });

    assert.equal(helpers.findMostRecentBookConvId(appData), "conv_alpha_01");
    assert.equal(readdirCalls, 1);

    // Add a newer book within the 15s TTL; cache should still return conv_alpha_01 without re-scanning.
    fs.writeFileSync(bookB, "{}");
    const t2 = new Date("2026-12-26T12:00:00Z");
    fs.utimesSync(bookB, t2, t2);
    nowMs += 14_999;
    assert.equal(helpers.findMostRecentBookConvId(appData), "conv_alpha_01");
    assert.equal(readdirCalls, 1);

    // Once 15s passes, it re-scans and picks up conv_beta_02.
    nowMs += 1;
    assert.equal(helpers.findMostRecentBookConvId(appData), "conv_beta_02");
    assert.equal(readdirCalls, 2);
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test("filterHotboxSwarmBoard keeps only allowed hotbox seat messages and returns empty for empty seats", () => {
  const mainPath = path.join(ROOT, "plugins", "john-book", "sidecars", "john_book", "main.mjs");
  const src = fs.readFileSync(mainPath, "utf8");

  const extractFn = (name) => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Could not find function ${name} in main.mjs`);
    let parenDepth = 0;
    let bodyStart = -1;
    for (let i = src.indexOf("(", start); i < src.length; i += 1) {
      if (src[i] === "(") parenDepth += 1;
      else if (src[i] === ")") {
        parenDepth -= 1;
        if (parenDepth === 0) {
          bodyStart = src.indexOf("{", i);
          break;
        }
      }
    }
    assert.ok(bodyStart >= 0, `Could not find body for ${name}`);
    let depth = 0;
    for (let i = bodyStart; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(`Unclosed function ${name}`);
  };

  const sandbox = {};
  vm.runInNewContext(
    [
      extractFn("parseIsoMs"),
      extractFn("buildAllowedHotboxSeats"),
      extractFn("isHotboxBoardEntryAllowed"),
      extractFn("filterHotboxSwarmBoard"),
      "this.buildAllowedHotboxSeats = buildAllowedHotboxSeats;",
      "this.filterHotboxSwarmBoard = filterHotboxSwarmBoard;",
    ].join("\n\n"),
    sandbox
  );

  const board = [
    { seq: 1, agent: "Diogenes", text: "Trim the fluff." },
    { seq: 2, agent: " c11-coreutils-builtin ", text: "COREUTILS_TESTS_OK" },
    { seq: 3, agent: "ui-shell-fix", text: "Updated CSS" },
    { seq: 4, agent: "adversarial-sec-1", text: "Sec probe done" },
    { seq: 5, agent: "policer-5", text: "Threshold check" },
    { seq: 6, agent: "coordinator", text: "@c11-dusk-vfs build the VFS" },
    { seq: 7, agent: "socrates", text: "Why is this layer duplicated?" },
    { seq: 8, sender: "DRE", text: "Logged john-1." },
  ];

  const bookWithSeats = {
    seats: [
      { name: "diogenes" },
      { name: " Socrates " },
      { name: "dre" },
    ],
  };

  const filtered = sandbox.filterHotboxSwarmBoard(board, bookWithSeats);
  assert.deepEqual(
    filtered.map((m) => m.seq),
    [1, 7, 8]
  );

  // Even if coordinator is explicitly listed as a seat, briefs addressed to non-hotbox workers are excluded.
  const bookWithCoord = {
    seats: [{ name: "diogenes" }, { name: "coordinator" }],
  };
  const filteredCoord = sandbox.filterHotboxSwarmBoard(
    [
      { seq: 10, agent: "coordinator", text: "@c11-firejail-xplat patch seccomp" },
      { seq: 11, agent: "coordinator", text: "@diogenes your turn" },
    ],
    bookWithCoord
  );
  assert.deepEqual(
    filteredCoord.map((m) => m.seq),
    [11]
  );

  // Empty seats must yield 0 messages (never fall back to dumping the whole swarm board).
  assert.deepEqual(Array.from(sandbox.filterHotboxSwarmBoard(board, { seats: [] })), []);
  assert.deepEqual(Array.from(sandbox.filterHotboxSwarmBoard(board, {})), []);

  // readBook preserves explicitEmptySeats when john-book.json explicitly sets seats: []
  assert.match(src, /const explicitEmptySeats = Boolean\(raw && typeof raw === 'object' && Array\.isArray\(raw\.seats\) && raw\.seats\.length === 0\);/);
  assert.match(src, /!exists \|\| bookInfo\.explicitEmptySeats\s*\?\s*\[\]\s*:\s*filterHotboxSwarmBoard\(rawSwarmBoard, book, sessionStartMs\);/);
});

function loadHotboxPayloadHarness({ nowFn = () => Date.now() } = {}) {
  const mainPath = path.join(ROOT, "plugins", "john-book", "sidecars", "john_book", "main.mjs");
  const src = fs.readFileSync(mainPath, "utf8");

  const extractFn = (name) => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Could not find function ${name} in main.mjs`);
    let parenDepth = 0;
    let bodyStart = -1;
    for (let i = src.indexOf("(", start); i < src.length; i += 1) {
      if (src[i] === "(") parenDepth += 1;
      else if (src[i] === ")") {
        parenDepth -= 1;
        if (parenDepth === 0) {
          bodyStart = src.indexOf("{", i);
          break;
        }
      }
    }
    assert.ok(bodyStart >= 0, `Could not find body for ${name}`);
    let depth = 0;
    for (let i = bodyStart; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(`Unclosed function ${name}`);
  };

  const { StringDecoder } = require("node:string_decoder");
  const { createHash } = require("node:crypto");
  const snippet = [
    "const CONV_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;",
    "const VALID_KINDS = new Set(['john', 'john-of-all-johns', 'idea', 'note', 'dispatch']);",
    "const VALID_BAR_STATUS = new Set(['shame', 'grinding', 'proud']);",
    "const ACTIVE_BUILDER_STATUSES = new Set(['working', 'running', 'active', 'in_progress', 'dispatched']);",
    "const MAX_TRANSCRIPT_CACHE = 256;",
    "const TRANSCRIPT_CHUNK_BYTES = 512 * 1024;",
    "const MAX_TRANSCRIPT_STEPS = 300;",
    "const MAX_PASS_TIMESTAMPS = 200;",
    "const MAX_SWARM_BOARD_MESSAGES = 40;",
    "const MAX_SWARM_BOARD_TEXT_CHARS = 400;",
    "const SWARM_META_CACHE = new Map();",
    "const MAX_SWARM_META_CACHE = 64;",
    "const FIVE_MIN_MS = 5 * 60 * 1000;",
    "const TEN_MIN_MS = 10 * 60 * 1000;",
    "const ACTIVE_WINDOW_MS = 90 * 1000;",
    "const DEFAULT_SEATS = [",
    "  { name: 'diogenes', role: 'Homeless Street Cynic', icon: 'D' },",
    "  { name: 'schizo', role: 'Pattern-Seer / Conspiracy Architect', icon: 'Z' },",
    "  { name: 'socrates', role: 'Philosopher / Gadfly', icon: 'S' },",
    "  { name: 'nietzsche', role: 'Iconoclast / Will-to-Power Thinker', icon: 'N' },",
    "  { name: 'epictetus', role: 'Stoic Pragmatist', icon: 'E' },",
    "  { name: 'dre', role: 'Note-Taker & Swarm Dispatcher', icon: 'R' },",
    "];",
    "const transcriptCache = new Map();",
    "const transcriptSinceCache = new Map();",
    "const __dirname = '/nonexistent';",
    extractFn("brainDirPath"),
    extractFn("isWithinDir"),
    extractFn("isWithinBrain"),
    extractFn("defaultSeatsClone"),
    extractFn("defaultBook"),
    extractFn("normalizeBook"),
    extractFn("readBook"),
    extractFn("buildAllowedHotboxSeats"),
    extractFn("buildAllowedHotboxMembers"),
    extractFn("filterHotboxSwarmMembers"),
    extractFn("isHotboxBoardEntryAllowed"),
    extractFn("filterHotboxSwarmBoard"),
    extractFn("summarizeHotboxBoardIndex"),
    extractFn("resolveSessionStartMs"),
    extractFn("readSwarmMeta"),
    extractFn("capTranscriptSteps"),
    extractFn("readTranscriptStats"),
    extractFn("readTranscriptStatsSince"),
    extractFn("parseIsoMs"),
    extractFn("isSwarmMemberWorking"),
    extractFn("computeTelemetry"),
    extractFn("computeEtag"),
    extractFn("buildBookPayload"),
    "this.buildBookPayload = buildBookPayload;",
    "this.computeTelemetry = computeTelemetry;",
    "this.readTranscriptStatsSince = readTranscriptStatsSince;",
  ].join("\n\n");

  const sandbox = {
    Buffer,
    StringDecoder,
    createHash,
    Date: Object.assign(
      class MockDate extends Date {
        static now() {
          return nowFn();
        }
        static parse(s) {
          return Date.parse(s);
        }
      },
      { parse: Date.parse, now: nowFn }
    ),
    join: path.join,
    resolvePath: path.resolve,
    sep: path.sep,
    existsSync: fs.existsSync,
    readFileSync: fs.readFileSync,
    statSync: fs.statSync,
    openSync: fs.openSync,
    readSync: fs.readSync,
    closeSync: fs.closeSync,
    realpathSync: fs.realpathSync,
  };

  vm.runInNewContext(snippet, sandbox);
  return sandbox;
}

test("Hotbox SMOKE TELEMETRY starts at 0 on freshly sparked session and scopes strictly to session members and post-spark turns", () => {
  const appData = createTempBrainDir();
  try {
    const parentConvId = "conv_parent_0001";
    const apiCompatConvId = "conv_apicompat_01";
    const diogenesConvId = "conv_diogenes_01";
    const socratesConvId = "conv_socrates_01";
    const builderConvId = "conv_builder_01";

    const sparkIso = "2026-12-30T23:20:30.000Z";
    const sparkMs = Date.parse(sparkIso);
    let nowMs = sparkMs + 120_000; // 2 minutes after spark, still 0 hits

    const writeTranscript = (cid, rows) => {
      const logDir = path.join(appData, "brain", cid, ".system_generated", "logs");
      fs.mkdirSync(logDir, { recursive: true });
      const file = path.join(logDir, "transcript.jsonl");
      fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
      const future = new Date(Date.now() + 2000);
      fs.utimesSync(file, future, future);
      return file;
    };

    // Parent conversation has hundreds of millions of historical tokens (both days old and recent).
    writeTranscript(parentConvId, [
      {
        created_at: "2026-12-28T10:00:00.000Z",
        input_tokens: 250_000_000,
        output_tokens: 39_660_000,
        cache_read_tokens: 4_500_000_000,
      },
      {
        created_at: new Date(sparkMs + 30_000).toISOString(),
        input_tokens: 500_000,
        output_tokens: 100_000,
        cache_read_tokens: 2_000_000,
      },
    ]);

    // Unrelated swarm worker running in the same parent conversation.
    writeTranscript(apiCompatConvId, [
      {
        created_at: new Date(sparkMs - 60_000).toISOString(),
        input_tokens: 40_000_000,
        output_tokens: 5_000_000,
        cache_read_tokens: 120_000_000,
      },
      {
        created_at: new Date(sparkMs + 45_000).toISOString(),
        input_tokens: 2_000_000,
        output_tokens: 500_000,
        cache_read_tokens: 10_000_000,
      },
    ]);

    // Reused/prior-session diogenes has tokens strictly BEFORE spark.
    writeTranscript(diogenesConvId, [
      {
        created_at: new Date(sparkMs - 300_000).toISOString(),
        input_tokens: 4_000_000,
        output_tokens: 1_000_000,
        cache_read_tokens: 5_320_000,
      },
    ]);

    // Swarm members + board with 50 historical non-hotbox messages and a pre-spark diogenes message.
    const swarmDir = path.join(appData, "brain", parentConvId, ".system_generated", "swarm");
    fs.mkdirSync(swarmDir, { recursive: true });
    fs.writeFileSync(
      path.join(swarmDir, "members.json"),
      JSON.stringify({
        members: {
          "api-compat": {
            conversation_id: apiCompatConvId,
            state: "working",
            phase: "RUNNING",
            wake_mode: "working",
            killed: false,
          },
          diogenes: {
            conversation_id: diogenesConvId,
            state: "waiting",
            killed: false,
          },
        },
      })
    );
    const boardLines = [];
    for (let i = 1; i <= 50; i += 1) {
      boardLines.push(
        JSON.stringify({
          seq: i,
          agent: "api-compat",
          time: new Date(sparkMs - 60_000 + i * 1000).toISOString(),
          text: `historical message ${i}`,
        })
      );
    }
    boardLines.push(
      JSON.stringify({
        seq: 51,
        agent: "diogenes",
        time: new Date(sparkMs - 5_000).toISOString(),
        text: "pre-spark message from earlier rotation",
      })
    );
    fs.writeFileSync(path.join(swarmDir, "board.jsonl"), boardLines.join("\n") + "\n");

    // Freshly sparked john-book.json (R1, 0 hits, no createdAt, only updatedAt like live coordinator writes).
    const bookPath = path.join(appData, "brain", parentConvId, "john-book.json");
    const bookObj = {
      title: "Blunt Rotation: Test Session",
      topic: "Verify zeroed telemetry on spark",
      inTheBlunt: "Sparking Round 1",
      round: 1,
      activeHolder: "diogenes",
      updatedAt: sparkIso,
      seats: [
        { name: "diogenes", role: "Homeless Street Cynic", icon: "D" },
        { name: "socrates", role: "Philosopher", icon: "S" },
        { name: "dre", role: "Note-Taker", icon: "R" },
      ],
      entries: [],
      dispatchedBuilders: [],
    };
    fs.writeFileSync(bookPath, JSON.stringify(bookObj, null, 2));
    const sparkDate = new Date(sparkMs);
    fs.utimesSync(bookPath, sparkDate, sparkDate);

    const harness = loadHotboxPayloadHarness({ nowFn: () => nowMs });
    const initial = harness.buildBookPayload(appData, parentConvId);

    assert.equal(initial.telemetry.tokensCrunched, 0);
    assert.equal(initial.telemetry.cacheReadTokens, 0);
    assert.equal(initial.telemetry.puffRate, 0);
    assert.equal(initial.telemetry.smokeDensityPct, 0);
    assert.equal(initial.telemetry.collectedAshLevel.pct, 0);
    assert.equal(initial.telemetry.collectedAshLevel.label, "Clean");
    assert.equal(initial.telemetry.activeWorkersCount, 0);
    assert.equal(initial.swarmHead, 0);
    assert.equal(initial.swarmBoard.length, 0);
    assert.deepEqual(Object.keys(initial.swarmMembers), ["diogenes"]);
    assert.equal(initial.telemetry.seatTokens.diogenes, undefined);

    // Phase 2: Hotbox seats + dispatched builder run turns AFTER spark; non-member also runs more turns.
    nowMs = sparkMs + 180_000;
    // Append post-spark turn to diogenes (straddling pre-spark and post-spark lines).
    const dioFile = path.join(appData, "brain", diogenesConvId, ".system_generated", "logs", "transcript.jsonl");
    fs.appendFileSync(
      dioFile,
      JSON.stringify({
        created_at: new Date(sparkMs + 140_000).toISOString(),
        input_tokens: 120_000,
        output_tokens: 30_000,
        cache_read_tokens: 450_000,
      }) + "\n"
    );
    fs.utimesSync(dioFile, new Date(nowMs + 4000), new Date(nowMs + 4000));

    // Newly spawned socrates and dispatched builder.
    writeTranscript(socratesConvId, [
      {
        created_at: new Date(sparkMs + 160_000).toISOString(),
        input_tokens: 80_000,
        output_tokens: 20_000,
        cache_read_tokens: 150_000,
      },
    ]);
    writeTranscript(builderConvId, [
      {
        created_at: new Date(sparkMs + 170_000).toISOString(),
        input_tokens: 50_000,
        output_tokens: 10_000,
        cache_read_tokens: 25_000,
      },
    ]);

    // Update members.json and board.jsonl with both Hotbox and non-hotbox activity.
    const membersPath = path.join(swarmDir, "members.json");
    fs.writeFileSync(
      membersPath,
      JSON.stringify({
        members: {
          "api-compat": {
            conversation_id: apiCompatConvId,
            state: "working",
            killed: false,
          },
          diogenes: {
            conversation_id: diogenesConvId,
            state: "waiting",
            killed: false,
          },
          socrates: {
            conversation_id: socratesConvId,
            state: "working",
            killed: false,
          },
          "env-builder": {
            conversation_id: builderConvId,
            state: "working",
            killed: false,
          },
        },
      })
    );
    fs.utimesSync(membersPath, new Date(nowMs + 4000), new Date(nowMs + 4000));

    const boardPath = path.join(swarmDir, "board.jsonl");
    fs.appendFileSync(
      boardPath,
      [
        JSON.stringify({
          seq: 52,
          agent: "api-compat",
          time: new Date(sparkMs + 130_000).toISOString(),
          text: "non-hotbox post-spark message",
        }),
        JSON.stringify({
          seq: 53,
          agent: "diogenes",
          time: new Date(sparkMs + 145_000).toISOString(),
          text: "First hotbox hit",
        }),
        JSON.stringify({
          seq: 54,
          agent: "socrates",
          time: new Date(sparkMs + 165_000).toISOString(),
          text: "Second hotbox hit",
        }),
      ].join("\n") + "\n"
    );
    fs.utimesSync(boardPath, new Date(nowMs + 4000), new Date(nowMs + 4000));

    bookObj.createdAt = sparkIso;
    bookObj.updatedAt = new Date(sparkMs + 170_000).toISOString();
    bookObj.dispatchedBuilders = [
      { name: "env-builder", johnTitle: "Build pool", status: "working", model: "default", timestamp: bookObj.updatedAt },
    ];
    fs.writeFileSync(bookPath, JSON.stringify(bookObj, null, 2));

    const after = harness.buildBookPayload(appData, parentConvId);

    // Expected tokens: diogenes post-spark (150k) + socrates (100k) + env-builder (60k) = 310,000
    assert.equal(after.telemetry.tokensCrunched, 310_000);
    // Expected cache reads: 450k + 150k + 25k = 625,000
    assert.equal(after.telemetry.cacheReadTokens, 625_000);
    assert.equal(after.telemetry.seatTokens.diogenes, 150_000);
    assert.equal(after.telemetry.seatTokens.socrates, 100_000);
    assert.ok(after.telemetry.puffRate > 0, `expected positive puffRate, got ${after.telemetry.puffRate}`);
    assert.ok(after.telemetry.collectedAshLevel.pct > 0, `expected positive ash pct, got ${after.telemetry.collectedAshLevel.pct}`);
    assert.equal(after.swarmHead, 2);
    assert.equal(after.swarmBoard.length, 2);
    assert.deepEqual(
      Array.from(after.swarmBoard, (m) => m.agent),
      ["diogenes", "socrates"]
    );
    assert.equal(after.swarmMembers["api-compat"], undefined);
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test("john_book sidecar serves static and PNG assets with Cache-Control: no-store and self-exits on main.mjs mtime/size change", () => {
  const sidecarMainPath = path.join(ROOT, "plugins", "john-book", "sidecars", "john_book", "main.mjs");
  const src = fs.readFileSync(sidecarMainPath, "utf8");
  assert.match(src, /const PNG_HEADERS = \{ 'Cache-Control': 'no-store' \};/);
  assert.match(src, /const SELF_WATCH_INTERVAL_MS = 2000;/);
  assert.match(src, /createSelfReloadWatcher\(SELF_FILE_PATH,\s*\{/);
  assert.match(src, /process\.exit\(0\)/);
  assert.doesNotMatch(src, /max-age=3600/);

  const startIdx = src.indexOf("function createSelfReloadWatcher(");
  assert.ok(startIdx >= 0, "createSelfReloadWatcher must exist in main.mjs");
  const bodyStart = src.indexOf(") {", startIdx);
  assert.ok(bodyStart > startIdx, "createSelfReloadWatcher body start must exist");
  let depth = 0;
  let endIdx = -1;
  for (let i = bodyStart + 2; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }
  assert.ok(endIdx > startIdx, "createSelfReloadWatcher block must parse cleanly");
  const fnSrc = src.slice(startIdx, endIdx);

  const createSelfReloadWatcher = vm.runInNewContext(
    `const SELF_WATCH_INTERVAL_MS = 2000; ${fnSrc}; createSelfReloadWatcher`,
    { statSync: fs.statSync, setInterval, clearInterval }
  );

  let currentStat = { isFile: () => true, mtimeMs: 1000, size: 500 };
  let changes = [];
  const watcher = createSelfReloadWatcher("/fake/main.mjs", {
    autoStart: false,
    statFn: () => {
      if (!currentStat) throw new Error("ENOENT");
      return currentStat;
    },
    onChange: (info) => changes.push(info),
  });

  // Unchanged mtime/size must not fire.
  assert.equal(watcher.checkNow(), false);
  assert.equal(changes.length, 0);

  // Transient ENOENT during cp/mv must be ignored without throwing.
  currentStat = null;
  assert.equal(watcher.checkNow(), false);
  assert.equal(changes.length, 0);

  // Restoring identical stat still does not fire.
  currentStat = { isFile: () => true, mtimeMs: 1000, size: 500 };
  assert.equal(watcher.checkNow(), false);
  assert.equal(changes.length, 0);

  // Updating mtimeMs or size triggers onChange exactly once.
  currentStat = { isFile: () => true, mtimeMs: 2500, size: 512 };
  assert.equal(watcher.checkNow(), true);
  assert.equal(changes.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(changes[0])), {
    prev: { mtimeMs: 1000, size: 500 },
    next: { mtimeMs: 2500, size: 512 },
  });

  // Subsequent checks after trigger are no-ops.
  currentStat = { isFile: () => true, mtimeMs: 3000, size: 600 };
  assert.equal(watcher.checkNow(), false);
  assert.equal(changes.length, 1);
  watcher.stop();
});
