import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    assert.equal(st.mode & 0o777, 0o600, "john-book.json must be written with mode 0600");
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

test("live.js and live.css wire the 3-tab John Book docked pane, SVG rotation graph, joint icon, inline triggers, Alt+J toggle, and cleanup without floating corner chrome", () => {
  const jsSrc = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const cssSrc = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  // Floating corner badge must NOT exist
  assert.doesNotMatch(jsSrc, /agy-john-book-btn/);
  assert.doesNotMatch(cssSrc, /agy-john-book-btn/);

  // live.js inline triggers & joint SVG icon checks
  assert.match(jsSrc, /const JOHN_BOOK_PANEL_ID = "agy-john-book-panel"/);
  assert.match(jsSrc, /const JOHN_BOOK_POLL_MS = 3000/);
  assert.match(jsSrc, /\/_agy\/john-book/);
  assert.match(jsSrc, /const JOHN_BOOK_JOINT_SVG =/);
  assert.match(jsSrc, /class="agy-jb-joint-icon"/);
  assert.match(jsSrc, /a\[href="#agy-john-book"\]/);
  assert.match(jsSrc, /a\[href\^="#agy-john-book\?"\]/);
  assert.match(jsSrc, /a\[href\^="https:\/\/agy\.local\/john-book"\]/);
  assert.match(jsSrc, /a\[href\^="sidecar:\/\/john-book"\]/);
  assert.match(jsSrc, /\.agy-jb-inline-btn/);
  assert.doesNotMatch(jsSrc, /createElement\("button"\)[\s\S]{0,160}data-agy-jb-sibling/);
  assert.match(jsSrc, /document\.addEventListener\("click",\s*onJohnBookInlineClick,\s*true\)/);
  assert.match(jsSrc, /document\.removeEventListener\("click",\s*onJohnBookInlineClick,\s*true\)/);
  assert.match(jsSrc, /johnBookController\.open\(convIdFromHref\)/);
  assert.match(jsSrc, /ev\.altKey && !ev\.ctrlKey && !ev\.metaKey && String\(ev\.key \|\| ""\)\.toLowerCase\(\) === "j"/);

  // 3 tabs (Overview, Board, Notes), SVG rotation graph, and rotation management actions
  assert.match(jsSrc, /\{ id: "overview", label: "Overview" \}/);
  assert.match(jsSrc, /\{ id: "board", label: "Board" \}/);
  assert.match(jsSrc, /\{ id: "notes", label: "Notes" \}/);
  assert.match(jsSrc, /agy-jb-graph-svg/);
  assert.match(jsSrc, /agy-jb-node-pulse/);
  assert.match(jsSrc, /agy-jb-graph-arrow/);
  assert.match(jsSrc, /agy-jb-graph-builder-edge/);
  assert.match(jsSrc, /action: "pass"/);
  assert.match(jsSrc, /action: "nextRound"/);
  assert.match(jsSrc, /action: "addSeat"/);
  assert.match(jsSrc, /action: "removeSeat"/);
  assert.match(jsSrc, /action: "setTargetBar"/);
  assert.match(jsSrc, /action: "crown"/);
  assert.match(jsSrc, /Crown John of all Johns/);
  assert.match(jsSrc, /Target Bar/);
  assert.match(jsSrc, /Members & Rotation/);
  assert.match(jsSrc, /John of all Johns/);
  assert.match(jsSrc, /Whipped-Out Johns/);
  assert.match(jsSrc, /Swarm Spurts/);
  assert.match(jsSrc, /John Book Internals \(JSON\)/);
  assert.match(jsSrc, /root\.dataset\.agyJbOpen = "1"/);
  assert.match(jsSrc, /--agy-jb-width/);
  assert.match(jsSrc, /window\.__agyJohnBook = /);
  assert.match(jsSrc, /johnBookController\.cleanup\(\)/);
  assert.match(jsSrc, /delete window\.__agyJohnBook/);

  // live.css wiring and theme-adaptive variables checks
  assert.match(cssSrc, /a\[href="#agy-john-book"\]/);
  assert.match(cssSrc, /\.agy-jb-inline-btn\s*\{/);
  assert.match(cssSrc, /\.agy-jb-joint-icon\s*\{/);
  assert.doesNotMatch(cssSrc, /\.agy-jb-inline-btn\[data-agy-jb-sibling="1"\]\s*\{/);
  assert.match(cssSrc, /#agy-john-book-panel\s*\{/);
  assert.match(cssSrc, /#agy-john-book-panel\.agy-jb-open\s*\{/);
  assert.match(cssSrc, /html\[data-agy-jb-open="1"\] #root\s*\{/);
  assert.match(cssSrc, /\.agy-jb-tabs\s*\{/);
  assert.match(cssSrc, /\.agy-jb-graph-svg\s*\{/);
  assert.match(cssSrc, /\.agy-jb-node-pulse\s*\{/);
  assert.match(cssSrc, /var\(--agy-theme-card,\s*var\(--agy-theme-surface,\s*var\(--agy-m3-surface\)\)\)/);
  assert.match(cssSrc, /\.agy-jb-pill-proud\s*\{/);
  assert.match(cssSrc, /\.agy-jb-pill-grinding\s*\{/);
  assert.match(cssSrc, /\.agy-jb-pill-shame\s*\{/);
  assert.match(cssSrc, /\.agy-jb-seat-active\s*\{/);
});
