import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const DEFAULT_CONFIG_DIR = path.join(os.homedir(), ".config", "holywisp-ci");
const API_BASE = "https://api.github.com";
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

const installationIdCache = new Map();
const installTokenCache = new Map();

export function clearGhAppCaches() {
  installationIdCache.clear();
  installTokenCache.clear();
}

export function loadGhAppConfig(configDir = process.env.HW_CI_CONFIG_DIR || DEFAULT_CONFIG_DIR) {
  const envPath = path.join(configDir, "ghapp.env");
  if (!fs.existsSync(envPath)) return { configured: false };
  const raw = fs.readFileSync(envPath, "utf8");
  const kv = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    kv[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  const appId = kv.HW_CI_GH_APP_ID || "";
  const appSlug = kv.HW_CI_GH_APP_SLUG || "holywisp-ci";
  const pemPath = kv.HW_CI_GH_APP_KEY_PATH || path.join(configDir, "ghapp.pem");
  if (!appId || !/^\d+$/.test(appId) || !fs.existsSync(pemPath)) {
    return { configured: false };
  }
  const pem = fs.readFileSync(pemPath, "utf8");
  if (!pem.includes("PRIVATE KEY")) {
    return { configured: false };
  }
  return { configured: true, appId, appSlug, pem, pemPath, configDir };
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function signGhAppJwt({ appId, pem, nowSec = Math.floor(Date.now() / 1000) }) {
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: nowSec - 60,
      exp: nowSec + 540,
      iss: String(appId),
    })
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer
    .sign(pem)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${signingInput}.${signature}`;
}

export async function getRepoInstallationToken({
  repo,
  config = loadGhAppConfig(),
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  if (!config || !config.configured) {
    throw new Error("GitHub App is not configured (missing ghapp.env or ghapp.pem)");
  }
  if (!repo) throw new Error("missing repo");

  const cacheKey = `${config.appId}:${repo.toLowerCase()}`;
  const cachedTok = installTokenCache.get(cacheKey);
  if (cachedTok && cachedTok.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > nowMs) {
    return { token: cachedTok.token, installationId: cachedTok.installationId, cached: true };
  }

  const jwt = signGhAppJwt({ appId: config.appId, pem: config.pem, nowSec: Math.floor(nowMs / 1000) });
  const jwtHeaders = {
    Authorization: `Bearer ${jwt}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "holywisp-ci-bot",
  };

  let installationId = installationIdCache.get(cacheKey);
  if (!installationId) {
    const instRes = await fetchImpl(`${API_BASE}/repos/${repo}/installation`, {
      method: "GET",
      headers: jwtHeaders,
    });
    if (!instRes.ok) {
      const txt = await instRes.text().catch(() => "");
      throw new Error(`GitHub App installation lookup failed for ${repo}: HTTP ${instRes.status} ${txt.slice(0, 160)}`);
    }
    const instData = await instRes.json();
    installationId = instData?.id;
    if (!installationId) {
      throw new Error(`GitHub App installation response missing id for ${repo}`);
    }
    installationIdCache.set(cacheKey, installationId);
  }

  const tokRes = await fetchImpl(`${API_BASE}/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: jwtHeaders,
  });
  if (!tokRes.ok) {
    const txt = await tokRes.text().catch(() => "");
    throw new Error(`GitHub App access token mint failed for ${repo}: HTTP ${tokRes.status} ${txt.slice(0, 160)}`);
  }
  const tokData = await tokRes.json();
  const token = tokData?.token;
  if (!token) {
    throw new Error(`GitHub App access token response missing token for ${repo}`);
  }
  const expiresAtMs = tokData?.expires_at ? Date.parse(tokData.expires_at) : nowMs + 55 * 60 * 1000;
  installTokenCache.set(cacheKey, { token, installationId, expiresAtMs });
  return { token, installationId, cached: false };
}

export async function ghAppApiRequest({
  repo,
  method = "POST",
  endpoint,
  body = undefined,
  config = loadGhAppConfig(),
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  const { token } = await getRepoInstallationToken({ repo, config, fetchImpl, nowMs });
  const url = endpoint.startsWith("http") ? endpoint : `${API_BASE}/${endpoint.replace(/^\/+/, "")}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "holywisp-ci-bot",
  };
  const init = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetchImpl(url, init);
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new Error(`GitHub App ${method} ${endpoint} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}
