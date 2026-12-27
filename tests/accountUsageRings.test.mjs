import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

function extractRingSnippet() {
  const src = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.js"), "utf8");
  const start = src.indexOf("// agy-ring-helpers:start");
  const end = src.indexOf("// agy-account-meta-helpers:start");
  assert.ok(start > 0 && end > start, "ring helper block must exist in live.js");
  return src.slice(start, end);
}

function makeFakeDoc() {
  const makeEl = (tag) => {
    const attrs = new Map();
    const children = [];
    return {
      tagName: tag,
      className: "",
      title: "",
      dataset: {},
      children,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      appendChild(c) { children.push(c); return c; },
    };
  };
  return {
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
  };
}

test("findUsageAccountForProfile matches cross-host profiles by email when names differ", () => {
  const code = `
    let latestUsage = {
      accounts: [
        {
          name: "default",
          email: "dingallen47@gmail.com",
          groups: [
            {
              displayName: "Gemini Models",
              buckets: [
                { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.5, disabled: false },
                { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.25, disabled: false },
              ],
            },
            {
              displayName: "Claude and GPT models",
              buckets: [
                { bucketId: "3p-5h", window: "5h", remainingFraction: 1, disabled: true, resetTime: null },
                { bucketId: "3p-weekly", window: "weekly", remainingFraction: 0, disabled: false, resetTime: "2026-12-30T10:55:07Z" },
              ],
            },
          ],
        },
      ],
    };
    const formatResetShort = () => "2d";
    const document = fakeDoc;
    ${extractRingSnippet()}
    ({ findUsageAccountForProfile, getProfileRingBuckets, getProfileRingSig, buildRingEl });
  `;
  const ctx = vm.createContext({ fakeDoc: makeFakeDoc(), Math, Map, Array, String, Number, Boolean });
  const api = vm.runInContext(code, ctx, { filename: "live-ring-helpers.js" });

  // Host profile name differs from devbox usage row name ("default"), but email matches.
  const hostProfile = { name: "dingallen47-gmail.com", email: "DINGALLEN47@gmail.com" };
  const matched = api.findUsageAccountForProfile(hostProfile);
  assert.ok(matched, "must match by lowercased email");
  assert.equal(matched.name, "default");

  const sig = api.getProfileRingSig(hostProfile);
  assert.equal(sig, "50,25,0d,0");

  const buckets = api.getProfileRingBuckets(hostProfile);
  const g5hEl = api.buildRingEl(buckets[0].col, buckets[0].bucket);
  const c5hEl = api.buildRingEl(buckets[2].col, buckets[2].bucket);
  const cWkEl = api.buildRingEl(buckets[3].col, buckets[3].bucket);
  const unknownEl = api.buildRingEl(buckets[0].col, null);

  assert.match(g5hEl.className, /agy-ring--ok/);
  assert.match(c5hEl.className, /agy-ring--low/);
  assert.doesNotMatch(c5hEl.className, /agy-ring--empty/);
  assert.doesNotMatch(c5hEl.className, /agy-ring--unknown/);
  assert.match(c5hEl.title, /weekly limit reached/);
  assert.match(cWkEl.className, /agy-ring--low/);
  assert.doesNotMatch(cWkEl.className, /agy-ring--empty/);
  assert.doesNotMatch(cWkEl.className, /agy-ring--unknown/);
  assert.match(unknownEl.className, /agy-ring--unknown/);
  assert.match(unknownEl.title, /quota unknown/);
});

test("mergeRemoteAndLocalUsage merges by email and prefers live groups over errors", () => {
  const cp = require(path.join(ROOT, "patches/antigravity/customPatches.js"));
  assert.equal(typeof cp.mergeRemoteAndLocalUsage, "function");

  const localVal = {
    accounts: [
      {
        name: "dingallen47-gmail.com",
        email: "dingallen47@gmail.com",
        error: "token refresh failed",
        groups: [],
      },
      {
        name: "soloudsolous-gmail.com",
        email: "soloudsolous@gmail.com",
        error: null,
        groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", remainingFraction: 0.96 }] }],
      },
    ],
  };
  const remoteVal = {
    accounts: [
      {
        name: "default",
        email: "dingallen47@gmail.com",
        error: null,
        groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", remainingFraction: 0.48 }] }],
      },
      {
        name: "soloudsolous-gmail.com",
        email: "soloudsolous@gmail.com",
        error: "timeout",
        groups: [],
      },
    ],
  };

  const merged = cp.mergeRemoteAndLocalUsage(remoteVal, localVal);
  assert.equal(merged.accounts.length, 2);

  const ding = merged.accounts.find((a) => a.email === "dingallen47@gmail.com");
  const soloud = merged.accounts.find((a) => a.email === "soloudsolous@gmail.com");
  assert.ok(ding && ding.groups.length === 1 && !ding.error, "remote live groups must beat local error");
  assert.ok(soloud && soloud.groups.length === 1 && !soloud.error, "local live groups must beat remote error");
});

test("no agy-ring--empty rule or class exists in live.css or live.js", () => {
  const css = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.css"), "utf8");
  const js = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.js"), "utf8");
  assert.doesNotMatch(css, /agy-ring--empty/);
  assert.doesNotMatch(js, /agy-ring--empty/);
});
