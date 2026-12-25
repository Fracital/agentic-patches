import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

test("resolveStickerProxyUrl maps numeric NekoWaifu-gif paths to /_agy/stickers/<id>", () => {
  const resolveSrc = extractFunction(LIVE_SRC, "resolveStickerProxyUrl");
  const ctx = vm.createContext({
    STICKER_ID_TO_GIF: Array.from({ length: 27 }, (_, i) => `file_${4486135 + i}.gif`),
    DEFAULT_PERSONA_PROXY_BASE: "http://127.0.0.1:29413",
    window: { __agyPersonaProxyBase: "http://127.0.0.1:29413" },
  });
  const fn = vm.runInContext(`${resolveSrc}\nresolveStickerProxyUrl`, ctx);
  assert.equal(fn("/home/dev/NekoWaifu-gif/4.gif"), "http://127.0.0.1:29413/_agy/stickers/4");
  assert.equal(fn("file:///home/dev/NekoWaifu-gif/26.gif"), "http://127.0.0.1:29413/_agy/stickers/26");
  assert.equal(fn("4"), "http://127.0.0.1:29413/_agy/stickers/4");
});

test("upgradeStickerChipElements replaces legacy Sticker N chips and leaves normal buttons alone", () => {
  const resolveSrc = extractFunction(LIVE_SRC, "resolveStickerProxyUrl");
  const upgradeSrc = extractFunction(LIVE_SRC, "upgradeStickerChipElements");

  const replaced = [];
  const styled = [];
  const makeChip = (text, { attrs = {}, inMessage = false, hasSvg = false, inCode = false } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      textContent: text,
      parentNode: {
        replaceChild(nextEl, prevEl) {
          replaced.push({ nextEl, prevEl });
        },
      },
      getAttribute(k) {
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      closest(sel) {
        if (inCode && sel.includes("code")) return {};
        if (inMessage && sel.includes(".prose")) return {};
        return null;
      },
      querySelector(sel) {
        if (sel === "svg" && hasSvg) return {};
        return null;
      },
    };
    return el;
  };

  const chipSticker = makeChip("Sticker 4", { inMessage: true, hasSvg: true });
  const chipNormal = makeChip("Open the Swarm UI", { inMessage: true, hasSvg: true });
  const chipInCode = makeChip("Sticker 4", { inMessage: true, hasSvg: true, inCode: true });
  const chipHref = makeChip("4.gif", {
    attrs: { href: "/home/dev/NekoWaifu-gif/12.gif" },
    inMessage: true,
  });
  const chipSpan = makeChip("GIF Sticker 6", {
    attrs: { class: "inline-flex" },
    inMessage: true,
  });

  const fakeDoc = {
    createElement(tag) {
      const attrs = {};
      return {
        tagName: tag.toUpperCase(),
        attrs,
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        getAttribute(k) {
          return attrs[k] || null;
        },
      };
    },
  };

  let queriedSelector = "";
  const root = {
    nodeType: 1,
    ownerDocument: fakeDoc,
    querySelectorAll(sel) {
      queriedSelector = sel;
      return [chipSticker, chipNormal, chipInCode, chipHref, chipSpan];
    },
  };

  const ctx = vm.createContext({
    STICKER_ID_TO_GIF: Array.from({ length: 27 }, (_, i) => `file_${4486135 + i}.gif`),
    DEFAULT_PERSONA_PROXY_BASE: "http://127.0.0.1:29413",
    window: { __agyPersonaProxyBase: "http://127.0.0.1:29413" },
    styleSticker(img) {
      styled.push(img);
    },
  });
  const fn = vm.runInContext(`${resolveSrc}\n${upgradeSrc}\nupgradeStickerChipElements`, ctx);
  const count = fn(root);
  assert.ok(queriedSelector.includes('span[class*="inline-flex"]'));
  assert.ok(queriedSelector.includes('span[class*="cursor-pointer"]'));
  assert.ok(queriedSelector.includes('span[title*="NekoWaifu"]'));
  assert.ok(queriedSelector.includes('span[data-file-path]'));
  assert.equal(count, 3);
  assert.equal(replaced.length, 3);
  assert.equal(replaced[0].nextEl.attrs.src, "http://127.0.0.1:29413/_agy/stickers/4");
  assert.equal(replaced[0].nextEl.attrs.alt, "Sticker 4");
  assert.equal(replaced[1].nextEl.attrs.src, "http://127.0.0.1:29413/_agy/stickers/12");
  assert.equal(replaced[2].nextEl.attrs.src, "http://127.0.0.1:29413/_agy/stickers/6");
  assert.equal(replaced[2].nextEl.attrs.alt, "Sticker 6");
  assert.equal(styled.length, 3);
});

test("standalone vida-global stickers.md rule exists and is compact enough to never truncate", () => {
  const rulePath = path.join(REPO_ROOT, "plugins/vida-global/rules/stickers.md");
  const stat = fs.statSync(rulePath);
  assert.ok(stat.size > 100 && stat.size < 1200, `expected compact rule, got ${stat.size} bytes`);
  const content = fs.readFileSync(rulePath, "utf8");
  assert.ok(content.includes("[sticker:<id>]"));
  assert.ok(content.includes("29413/_agy/stickers/"));
});
