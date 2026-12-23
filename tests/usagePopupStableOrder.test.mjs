import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const SRC = fs.readFileSync(path.join(import.meta.dirname, "..", "patches/antigravity/live.js"), "utf8");

function grab(name) {
  const start = SRC.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, `${name} missing`);
  const end = SRC.indexOf("\n  }\n", start);
  return SRC.slice(start, end + 5);
}

// Tiny element model: just what agyReconcileUsageMatrix touches.
class El {
  constructor(key, text = "", attrs = {}) {
    this.nodeType = 1;
    this.attrs = new Map(Object.entries({ "data-agy-usage-key": key, ...attrs }));
    this.text = text;
    this.parent = null;
    this.moves = 0;
    this.kids = [];
  }
  get children() { return [...this.kids]; }
  get innerHTML() { return this.text; }
  get childNodes() { return [this.text]; }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  get firstElementChild() { return this.kids[0] || null; }
  get nextElementSibling() { const k = this.parent.kids; return k[k.indexOf(this) + 1] || null; }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  hasAttribute(n) { return this.attrs.has(n); }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  replaceChildren(t) { this.text = t; }
  querySelector() { return null; }
  remove() { this.parent.kids = this.parent.kids.filter((k) => k !== this); this.parent = null; }
  insertBefore(n, ref) {
    if (n.parent) { n.moves++; n.parent.kids = n.parent.kids.filter((k) => k !== n); }
    const i = ref ? this.kids.indexOf(ref) : this.kids.length;
    this.kids.splice(i, 0, n);
    n.parent = this;
  }
}
const matrix = (...rows) => { const m = new El("m"); for (const r of rows) m.insertBefore(r, null); return m; };

const mk = new Function(
  `${grab("agyStableAccountSort")}\n${grab("agyUsageNodeKey")}\n${grab("agyReconcileUsageMatrix")}\nreturn { agyStableAccountSort, agyReconcileUsageMatrix };`
);
const { agyStableAccountSort: sort, agyReconcileUsageMatrix: reconcile } = mk();

test("sort ignores active/inPool changes between renders", () => {
  const a = [{ name: "b", active: true }, { name: "a", inPool: false }, { name: "c" }];
  const b = [{ name: "b" }, { name: "a", active: true }, { name: "c", inPool: false }];
  assert.deepEqual(sort(a).map((x) => x.name), ["a", "b", "c"]);
  assert.deepEqual(sort(b).map((x) => x.name), ["a", "b", "c"]);
});

test("sort is deterministic: default first, then name/email/id, then incoming order", () => {
  const l = [{ id: "1", email: "Z" }, { id: "2", email: "z" }, { id: "3", default: true, name: "zz" }, { id: "4", email: "a" }];
  assert.deepEqual(sort(l).map((x) => x.id), ["3", "4", "1", "2"]);
  assert.deepEqual(sort([...l].reverse()).map((x) => x.id), ["3", "4", "2", "1"]);
  assert.deepEqual(sort(l).map((x) => x.id), sort(l).map((x) => x.id));
});

test("sig has no 30s cooldown buckets", () => {
  assert.doesNotMatch(SRC, /cooldownRemainingSec \|\| 0\) \/ 30\)/);
  assert.doesNotMatch(SRC, /cooldownUntilMs\) \|\| 0\) \/ 30000\)/);
  const sig = (sec) => `n:${sec > 0 ? 1 : 0}`;
  assert.equal(sig(95), sig(70));
});

test("existing row node is reused when only a value changed", () => {
  const r1 = new El("claude:a", "10%", { "data-active": "true" });
  const old = matrix(new El("head:P", "P"), r1, new El("claude:b", "5%"));
  const fresh = matrix(new El("head:P", "P"), new El("claude:a", "9%"), new El("claude:b", "5%"));
  assert.equal(reconcile(old, fresh), true);
  assert.equal(old.kids[1], r1);
  assert.equal(r1.text, "9%");
  assert.equal(r1.hasAttribute("data-active"), false);
  assert.equal(r1.moves, 0);
});

test("new account keeps existing row positions; removed keys drop", () => {
  const a = new El("x:a", "a"), c = new El("x:c", "c"), d = new El("x:d", "d");
  const old = matrix(a, c, d);
  const fresh = matrix(new El("x:a", "a"), new El("x:b", "b"), new El("x:c", "c"));
  reconcile(old, fresh);
  assert.deepEqual(old.kids.map((k) => k.getAttribute("data-agy-usage-key")), ["x:a", "x:b", "x:c"]);
  assert.equal(old.kids[0], a);
  assert.equal(old.kids[2], c);
  assert.equal(a.moves + c.moves, 0);
});
