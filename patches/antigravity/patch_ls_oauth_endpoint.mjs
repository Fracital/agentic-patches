#!/usr/bin/env node
// Reverts the 2026-12-20 experiment that rewrote the OAuth token and userinfo URLs inside
// language_server to http://127.0.0.1:29413. It cannot work: the proxy port is not fixed
// (the host proxy listens on a random port), so every token refresh failed with
// "connection refused" and took all models down, MiniMax included, and no mod toggle
// could undo a patched binary. This file now only restores the stock URLs, so any binary
// patched earlier is healed on the next update. Nothing patches these URLs any more.
import fs from "node:fs";
import path from "node:path";

const PAIRS = [
  ["https://oauth2.googleapis.com/token", "http://127.0.0.1:29413/_agy/oauth/t"],
  ["https://www.googleapis.com/oauth2/v2/userinfo", "http://127.0.0.1:29413/_agy/oauth/v2/userinfo"],
].map(([orig, patched]) => ({ orig: Buffer.from(orig), patched: Buffer.from(patched) }));

for (const p of PAIRS) {
  if (p.orig.length !== p.patched.length) throw new Error("URL pair length mismatch");
}

function offsetsOf(data, needle) {
  const out = [];
  for (let pos = data.indexOf(needle); pos !== -1; pos = data.indexOf(needle, pos + needle.length)) out.push(pos);
  return out;
}

export function restoreLanguageServerOAuthEndpoint(lsPath, opts = {}) {
  const resolved = path.resolve(lsPath);
  const st = fs.statSync(resolved);
  const data = fs.readFileSync(resolved);
  const sites = PAIRS.map((p) => ({ p, offs: offsetsOf(data, p.patched) }));
  const total = sites.reduce((n, s) => n + s.offs.length, 0);
  if (total === 0) return { status: "stock", lsPath: resolved };
  if (opts.checkOnly || opts.dryRun) return { status: "would_restore", lsPath: resolved, count: total };
  for (const { p, offs } of sites) for (const off of offs) p.orig.copy(data, off);
  const tmp = `${resolved}.restore-tmp.${process.pid}`;
  try {
    fs.writeFileSync(tmp, data);
    fs.chmodSync(tmp, st.mode || 0o755);
    fs.renameSync(tmp, resolved);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
  return { status: "restored", lsPath: resolved, count: total };
}
