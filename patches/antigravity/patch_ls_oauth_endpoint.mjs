#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

export const OAUTH_TOKEN_URL_ORIG = "https://oauth2.googleapis.com/token";
export const OAUTH_TOKEN_URL_PATCHED = "http://127.0.0.1:29413/_agy/oauth/t";

export const OAUTH_USERINFO_URL_ORIG = "https://www.googleapis.com/oauth2/v2/userinfo";
export const OAUTH_USERINFO_URL_PATCHED = "http://127.0.0.1:29413/_agy/oauth/v2/userinfo";

const URL_PAIRS = [
  {
    name: "oauth_token",
    orig: OAUTH_TOKEN_URL_ORIG,
    patched: OAUTH_TOKEN_URL_PATCHED,
    origBuf: Buffer.from(OAUTH_TOKEN_URL_ORIG, "utf8"),
    patchedBuf: Buffer.from(OAUTH_TOKEN_URL_PATCHED, "utf8"),
  },
  {
    name: "oauth_userinfo",
    orig: OAUTH_USERINFO_URL_ORIG,
    patched: OAUTH_USERINFO_URL_PATCHED,
    origBuf: Buffer.from(OAUTH_USERINFO_URL_ORIG, "utf8"),
    patchedBuf: Buffer.from(OAUTH_USERINFO_URL_PATCHED, "utf8"),
  },
];

for (const pair of URL_PAIRS) {
  if (pair.origBuf.length !== pair.patchedBuf.length) {
    throw new Error(`OAuth URL patch ${pair.name} must be exact same byte length`);
  }
}

function findUnquotedOffsets(data, needle) {
  const offsets = [];
  let pos = 0;
  while (pos <= data.length - needle.length) {
    const idx = data.indexOf(needle, pos);
    if (idx === -1) break;
    // Skip occurrences inside formatted error messages like Post "https://oauth2.googleapis.com/token": ...
    if (idx === 0 || data[idx - 1] !== 0x22) {
      offsets.push(idx);
    }
    pos = idx + needle.length;
  }
  return offsets;
}

export function findOAuthEndpointPatchSites(data) {
  const origSites = [];
  const patchedSites = [];
  const byPair = {};
  for (const pair of URL_PAIRS) {
    const orig = findUnquotedOffsets(data, pair.origBuf);
    const patched = findUnquotedOffsets(data, pair.patchedBuf);
    byPair[pair.name] = { orig, patched };
    origSites.push(...orig);
    patchedSites.push(...patched);
  }
  return { origSites, patchedSites, byPair };
}

export function patchLanguageServerOAuthEndpoint(lsPath, opts = {}) {
  const resolved = path.resolve(lsPath);
  const dryRun = Boolean(opts.dryRun || opts.checkOnly);
  const st = fs.statSync(resolved);
  const data = fs.readFileSync(resolved);
  const { origSites, patchedSites, byPair } = findOAuthEndpointPatchSites(data);

  if (patchedSites.length > 0 && origSites.length === 0) {
    return { status: "already_patched", lsPath: resolved, offsets: patchedSites, byPair };
  }
  if (origSites.length === 0) {
    return { status: "skipped", reason: "oauth urls not found", lsPath: resolved };
  }
  if (dryRun) {
    return { status: "would_patch", lsPath: resolved, offsets: origSites, byPair };
  }

  for (const pair of URL_PAIRS) {
    for (const off of byPair[pair.name].orig) {
      pair.patchedBuf.copy(data, off);
    }
  }

  const tmpPath = `${resolved}.oauth-tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, data);
    fs.chmodSync(tmpPath, st.mode || 0o755);
    fs.renameSync(tmpPath, resolved);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }

  return { status: "patched", lsPath: resolved, offsets: origSites, byPair };
}
