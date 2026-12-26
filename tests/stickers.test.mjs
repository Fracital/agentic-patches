import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(ROOT, "patches", "antigravity", "accountProxy.js");

const require = createRequire(import.meta.url);
const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);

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
    buffer() {
      return Buffer.concat(chunks);
    },
    text() {
      return this.buffer().toString("utf8");
    },
    json() {
      return JSON.parse(this.text());
    },
  };
}

function makeMockReq(method, url) {
  const req = Readable.from([]);
  req.method = method;
  req.url = url;
  req.headers = {};
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

test("OPTIONS /_agy/stickers* returns 204 with CORS headers", async () => {
  const mgr = new AccountProxyManager();

  const optManifest = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("OPTIONS", "/_agy/stickers"), optManifest);
  assert.equal(optManifest.statusCode, 204);
  assert.equal(optManifest.headers["Access-Control-Allow-Origin"], "*");

  const optItem = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("OPTIONS", "/_agy/stickers/2"), optItem);
  assert.equal(optItem.statusCode, 204);
  assert.equal(optItem.headers["Access-Control-Allow-Origin"], "*");
});

test("GET /_agy/stickers returns valid JSON manifest containing id 2", async () => {
  const mgr = new AccountProxyManager();
  const res = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers"), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  assert.equal(res.headers["Cache-Control"], "public, max-age=300");

  const manifest = res.json();
  assert.ok(manifest && typeof manifest === "object");
  assert.ok(manifest["2"], "manifest should contain id 2");
  assert.equal(manifest["2"].gif, "file_4486136.gif");
});

test("GET /_agy/stickers/2 and /_agy/stickers/2.gif return 200 image/gif with GIF8 magic bytes", async () => {
  const mgr = new AccountProxyManager();

  for (const url of ["/_agy/stickers/2", "/_agy/stickers/2.gif"]) {
    const res = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", url), res);

    assert.equal(res.statusCode, 200, `expected 200 for ${url}`);
    assert.equal(res.headers["Content-Type"], "image/gif");
    assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
    assert.equal(res.headers["Cache-Control"], "public, max-age=31536000, immutable");

    const buf = res.buffer();
    assert.ok(buf.length > 4, "GIF buffer should be non-empty");
    assert.equal(buf.subarray(0, 4).toString("ascii"), "GIF8");
  }
});

test("GET /_agy/stickers/file_4486136.gif returns 200 with Content-Type image/gif", async () => {
  const mgr = new AccountProxyManager();
  const res = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers/file_4486136.gif"), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "image/gif");
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  assert.equal(res.headers["Cache-Control"], "public, max-age=31536000, immutable");
  assert.equal(res.buffer().subarray(0, 4).toString("ascii"), "GIF8");
});

test("Path traversal attempts return 400 or 404 JSON", async () => {
  const mgr = new AccountProxyManager();
  const cases = [
    "/_agy/stickers/..%2F..%2Fetc%2Fpasswd",
    "/_agy/stickers/../stickers.json",
    "/_agy/stickers/..%5Cstickers.json",
    "/_agy/stickers/stickers.json",
  ];

  for (const url of cases) {
    const res = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", url), res);
    assert.ok(res.statusCode === 400 || res.statusCode === 404, `expected 400 or 404 for ${url}, got ${res.statusCode}`);
    assert.equal(res.headers["Content-Type"], "application/json");
    assert.equal(res.json().ok, false);
  }
});

test("Unknown numeric ID 999 returns 404 JSON", async () => {
  const mgr = new AccountProxyManager();
  const res = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers/999"), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.headers["Content-Type"], "application/json");
  assert.equal(res.json().ok, false);
});

test("AccountProxyManager loads bundled stickers/manifest.json format ({ version: 1, stickers: ... })", async () => {
  const mgr = new AccountProxyManager();
  mgr.stickerManifestPath = path.join(ROOT, "stickers", "manifest.json");
  mgr.allowStickerAutoFetch = false;

  const resManifest = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers"), resManifest);
  assert.equal(resManifest.statusCode, 200);
  const manifest = resManifest.json();
  assert.ok(manifest["24"], "normalized manifest should expose id 24 at top level");
  assert.equal(manifest["24"].gif, "file_4486159.gif");
  assert.ok(manifest["24"].url.includes("stickers-v1/file_4486159.gif"));

  const res24 = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers/24"), res24);
  assert.equal(res24.statusCode, 200);
  assert.equal(res24.headers["Content-Type"], "image/gif");
  assert.equal(res24.buffer().subarray(0, 4).toString("ascii"), "GIF8");
});

test("live.js refreshStickerProxyUrls skips loaded stickers, resets errStep on broken ones, and wires step-3 retry", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "live.js"), "utf8");
  assert.ok(src.includes("if (img.complete === true && Number(img.naturalWidth) > 0)"));
  assert.ok(src.includes('if (img.dataset) img.dataset.agyStickerErrStep = "0";'));
  assert.ok(src.includes('if (step < 3)'));
  assert.ok(src.includes('img.dataset.agyStickerErrStep = "3";'));
  assert.ok(src.includes('img.addEventListener("load", () => {'));
});

test("live.js unwraps standalone inline <code>[sticker:id]</code> tokens while keeping <pre> and real code intact", async () => {
  const fs = await import("node:fs");
  const vm = await import("node:vm");
  const src = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "live.js"), "utf8");

  function extractFn(name) {
    const marker = `  function ${name}(`;
    const start = src.indexOf(marker);
    assert.ok(start !== -1, `missing function ${name} in live.js`);
    let depth = 0;
    let seenBrace = false;
    for (let i = start; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === "{") {
        depth += 1;
        seenBrace = true;
      } else if (ch === "}") {
        depth -= 1;
        if (seenBrace && depth === 0) {
          return src.slice(start, i + 1);
        }
      }
    }
    throw new Error(`unterminated function ${name}`);
  }

  function makeEl(tag, text = "", children = []) {
    const attrs = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      childNodes: [],
      parentElement: null,
      parentNode: null,
      dataset: {},
      style: {},
      className: "",
      draggable: false,
      get firstElementChild() {
        return el.childNodes.find((c) => c.nodeType === 1) || null;
      },
      get nextElementSibling() {
        return null;
      },
      get textContent() {
        return el.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
      },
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
      addEventListener() {},
      appendChild(child) {
        if (child.nodeType === 11) {
          for (const sub of child.childNodes) el.appendChild(sub);
          return child;
        }
        child.parentElement = el;
        child.parentNode = el;
        el.childNodes.push(child);
        return child;
      },
      replaceChild(newChild, oldChild) {
        const idx = el.childNodes.indexOf(oldChild);
        assert.ok(idx !== -1, "oldChild must be a child of parent");
        const incoming = newChild.nodeType === 11 ? newChild.childNodes : [newChild];
        for (const sub of incoming) {
          sub.parentElement = el;
          sub.parentNode = el;
        }
        el.childNodes.splice(idx, 1, ...incoming);
        oldChild.parentElement = null;
        oldChild.parentNode = null;
        return oldChild;
      },
      closest(selector) {
        const parts = selector.split(",").map((s) => s.trim().toLowerCase());
        let cur = el;
        while (cur) {
          const t = String(cur.tagName || "").toLowerCase();
          if (parts.includes(t)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(selector) {
        const want = String(selector).toLowerCase();
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes || []) {
            if (c.nodeType === 1) {
              if (String(c.tagName).toLowerCase() === want) out.push(c);
              walk(c);
            }
          }
        };
        walk(el);
        return out;
      },
    };
    if (text) {
      el.appendChild({ nodeType: 3, nodeValue: String(text), ownerDocument: fakeDoc, parentElement: el, parentNode: el });
    }
    for (const c of children) el.appendChild(c);
    return el;
  }

  const fakeDoc = {
    createDocumentFragment() {
      const nodes = [];
      return {
        nodeType: 11,
        childNodes: nodes,
        appendChild(n) {
          nodes.push(n);
          return n;
        },
      };
    },
    createTextNode(val) {
      return { nodeType: 3, nodeValue: String(val), ownerDocument: fakeDoc, parentElement: null, parentNode: null };
    },
    createElement(tag) {
      const el = makeEl(tag);
      el.ownerDocument = fakeDoc;
      return el;
    },
    createTreeWalker(rootEl) {
      const list = [];
      const walk = (n) => {
        for (const c of n.childNodes || []) {
          if (c.nodeType === 3) list.push(c);
          else if (c.nodeType === 1) walk(c);
        }
      };
      walk(rootEl);
      let idx = 0;
      return { nextNode: () => (idx < list.length ? list[idx++] : null) };
    },
  };

  function toMarkup(node) {
    if (node.nodeType === 3) return node.nodeValue;
    const tag = node.tagName.toLowerCase();
    if (tag === "img") {
      return `<img data-agy-sticker="${node.getAttribute("data-agy-sticker")}" src="${node.getAttribute("src")}" alt="${node.getAttribute("alt")}">`;
    }
    return `<${tag}>${node.childNodes.map(toMarkup).join("")}</${tag}>`;
  }

  const ctx = vm.createContext({
    window: {},
    document: fakeDoc,
    HTMLElement: class HTMLElement {},
    NodeFilter: { SHOW_TEXT: 4 },
    MENU_ID: "agy-account-menu",
    ACCOUNTS_VIEW_ID: "agy-settings-accounts-view",
    MODS_VIEW_ID: "agy-settings-mods-view",
  });
  const api = vm.runInContext(
    `(() => {
      const stickerStyledParent = new WeakMap();
      function hideStickerCaptionsIn() {}
      function markStickerWrap() {}
      function isStickerCaptionText() { return false; }
      ${extractFn("resolveStickerProxyUrl")}
      ${extractFn("isStickerImg")}
      ${extractFn("resolveStickerFallbackTarget")}
      ${extractFn("styleSticker")}
      ${extractFn("shouldSkipStickerTextParent")}
      ${extractFn("shouldSkipStickerContainer")}
      ${src.slice(src.indexOf("  const STICKER_COUNT = 27;"), src.indexOf("  function replaceStickerTokensInTextNode"))}
      ${extractFn("replaceStickerTokensInTextNode")}
      ${extractFn("unwrapInlineStickerCodeEl")}
      ${extractFn("scanStickerTokensInRoot")}
      return { scanStickerTokensInRoot, unwrapInlineStickerCodeEl, replaceStickerTokensInTextNode };
    })()`,
    ctx
  );

  // 1. Message with a fenced code block followed by an inline-backticked sticker (exact vibeOS pattern).
  const msg1 = makeEl("div", "", [
    makeEl("pre", "", [makeEl("code", "const ok = true;")]),
    makeEl("p", "", [
      { nodeType: 3, nodeValue: "Running now! ", ownerDocument: fakeDoc },
      makeEl("code", "[sticker:25]"),
    ]),
  ]);
  const before1 = toMarkup(msg1);
  assert.equal(api.scanStickerTokensInRoot(msg1), 1);
  const after1 = toMarkup(msg1);
  assert.equal(
    before1,
    "<div><pre><code>const ok = true;</code></pre><p>Running now! <code>[sticker:25]</code></p></div>"
  );
  assert.equal(
    after1,
    '<div><pre><code>const ok = true;</code></pre><p>Running now! <img data-agy-sticker="1" src="http://127.0.0.1:29413/_agy/stickers/25" alt="Sticker 25"></p></div>'
  );

  // 2. Standalone inline sticker inside <p><code>[sticker:24]</code></p>.
  const msg2 = makeEl("p", "", [makeEl("code", "[sticker:24]")]);
  assert.equal(api.scanStickerTokensInRoot(msg2), 1);
  assert.equal(
    toMarkup(msg2),
    '<p><img data-agy-sticker="1" src="http://127.0.0.1:29413/_agy/stickers/24" alt="Sticker 24"></p>'
  );

  // 3. Multiple stickers inside one inline <code>.
  const msg3 = makeEl("p", "", [makeEl("code", "[sticker:2] [sticker:25]")]);
  assert.equal(api.scanStickerTokensInRoot(msg3), 2);
  assert.equal(
    toMarkup(msg3),
    '<p><img data-agy-sticker="1" src="http://127.0.0.1:29413/_agy/stickers/2" alt="Sticker 2"> <img data-agy-sticker="1" src="http://127.0.0.1:29413/_agy/stickers/25" alt="Sticker 25"></p>'
  );

  // 4. Sticker inside a fenced <pre><code> block is NOT unwrapped.
  const msg4 = makeEl("div", "", [makeEl("pre", "", [makeEl("code", "[sticker:2]")])]);
  assert.equal(api.scanStickerTokensInRoot(msg4), 0);
  assert.equal(toMarkup(msg4), "<div><pre><code>[sticker:2]</code></pre></div>");

  // 5. Real inline code containing a sticker token mixed with other code is NOT unwrapped.
  const msg5 = makeEl("p", "", [makeEl("code", 'const s = "[sticker:2]";')]);
  assert.equal(api.scanStickerTokensInRoot(msg5), 0);
  assert.equal(toMarkup(msg5), '<p><code>const s = "[sticker:2]";</code></p>');

  // 6. Out-of-range id wraps deterministically into 0..26 inside inline <code>.
  const msg6 = makeEl("p", "", [makeEl("code", "[sticker:99]")]);
  assert.equal(api.scanStickerTokensInRoot(msg6), 1);
  assert.equal(
    toMarkup(msg6),
    '<p><img data-agy-sticker="1" src="http://127.0.0.1:29413/_agy/stickers/18" alt="Sticker 18"></p>'
  );
});
