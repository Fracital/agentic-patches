#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

export const OAUTH_TOKEN_URL_ORIG = "https://oauth2.googleapis.com/token";
export const OAUTH_TOKEN_URL_PATCHED = "http://127.0.0.1:29413/_agy/oauth/t";

if (Buffer.byteLength(OAUTH_TOKEN_URL_ORIG, "utf8") !== Buffer.byteLength(OAUTH_TOKEN_URL_PATCHED, "utf8")) {
  throw new Error("OAuth token URL patch must be exact same byte length");
}

const ORIG_BUF = Buffer.from(OAUTH_TOKEN_URL_ORIG, "utf8");
const PATCHED_BUF = Buffer.from(OAUTH_TOKEN_URL_PATCHED, "utf8");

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
  const origSites = findUnquotedOffsets(data, ORIG_BUF);
  const patchedSites = findUnquotedOffsets(data, PATCHED_BUF);
  return { origSites, patchedSites };
}

export function patchLanguageServerOAuthEndpoint(lsPath, opts = {}) {
  const resolved = path.resolve(lsPath);
  const dryRun = Boolean(opts.dryRun || opts.checkOnly);
  const st = fs.statSync(resolved);
  const data = fs.readFileSync(resolved);
  const { origSites, patchedSites } = findOAuthEndpointPatchSites(data);

  if (patchedSites.length > 0 && origSites.length === 0) {
    return { status: "already_patched", lsPath: resolved, offsets: patchedSites };
  }
  if (origSites.length === 0) {
    return { status: "skipped", reason: "oauth token url not found", lsPath: resolved };
  }
  if (dryRun) {
    return { status: "would_patch", lsPath: resolved, offsets: origSites };
  }

  for (const off of origSites) {
    PATCHED_BUF.copy(data, off);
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

  return { status: "patched", lsPath: resolved, offsets: origSites };
}
