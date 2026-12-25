import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadGhAppConfig, ghAppApiRequest } from "./gh-app-auth.mjs";
import { sanitizeAscii, redactDiffSecrets } from "./cos-github-auditor.mjs";

const execFileAsync = promisify(execFile);

export const ALLOWED_GITHUB_OWNERS = Object.freeze(["fracital", "e9x", "y9x", "aireplacedu"]);
const ALLOWED_OWNER_SET = new Set(ALLOWED_GITHUB_OWNERS);
const REPO_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/;
const GITHUB_REMOTE_RE = /^(?:git@[^:]+:|https?:\/\/[^/]+\/)([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i;

export const DEFAULT_REPO_DEPLOY_META = Object.freeze({
  "fracital/holywisp": {
    url: "https://wisp.baby",
    pmUrl: "https://pm.eli.gift/packages/holywisp",
    environment: "production",
  },
  "fracital/powermouse": {
    url: "https://powermouse.int.eli.gift",
    environment: "production",
  },
  "fracital/vibeos": {
    url: "https://vibeos.eli.gift",
    environment: "production",
  },
  "fracital/cantseegravity": {
    url: "https://cantseegravity.int.eli.gift",
    environment: "production",
  },
  "fracital/estrogen": {
    url: "https://pm.eli.gift/packages/@sysce/estrogen",
    environment: "pm.eli.gift",
  },
  "fracital/krunknative": {
    url: "https://krunk.io",
    environment: "production",
  },
  "fracital/infra": {
    url: "https://wisp.baby",
    environment: "production",
  },
});

const VALID_STATES = new Set(["error", "failure", "inactive", "in_progress", "queued", "pending", "success"]);

function assertAllowedRepo(repo) {
  const s = String(repo || "").trim();
  const m = REPO_RE.exec(s);
  if (!m) throw new Error(`Invalid repository name: ${s}`);
  const owner = m[1].toLowerCase();
  if (m[1] === "." || m[1] === ".." || m[2] === "." || m[2] === "..") {
    throw new Error(`Invalid repository path segment: ${s}`);
  }
  if (!ALLOWED_OWNER_SET.has(owner)) {
    throw new Error(
      `Repository owner '${m[1]}' is not allowlisted (allowed: ${ALLOWED_GITHUB_OWNERS.join(", ")})`
    );
  }
  return s;
}

function redactPayloadValue(value, depth = 0) {
  if (depth > 4) return "[TRUNCATED]";
  if (typeof value === "string") {
    return redactDiffSecrets(sanitizeAscii(value), 500);
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactPayloadValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/(token|secret|password|passwd|api[_-]?key|private[_-]?key|authorization)/i.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactPayloadValue(v, depth + 1);
      }
    }
    return out;
  }
  return sanitizeAscii(String(value));
}

function sanitizeDescription(desc, maxLen = 140) {
  const clean = redactDiffSecrets(sanitizeAscii(desc || ""), maxLen + 50)
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3)}...`;
}

function sanitizeUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (/^https?:\/\/\S+$/i.test(s)) return s;
  return "";
}

export async function resolveRepoFromGitDir(repoPath, { execImpl = execFileAsync } = {}) {
  const dir = String(repoPath || "").trim();
  if (!dir || !fs.existsSync(dir)) return null;
  try {
    const [{ stdout: remoteOut }, { stdout: shaOut }] = await Promise.all([
      execImpl("git", ["-C", dir, "remote", "get-url", "origin"], { timeout: 10_000 }),
      execImpl("git", ["-C", dir, "rev-parse", "HEAD"], { timeout: 10_000 }),
    ]);
    const remote = String(remoteOut || "").trim();
    const ref = String(shaOut || "").trim();
    const m = GITHUB_REMOTE_RE.exec(remote);
    if (!m || !ref) return null;
    const owner = m[1];
    const name = m[2];
    if (!ALLOWED_OWNER_SET.has(owner.toLowerCase())) return null;

    let pkgName = "";
    let pkgVersion = "";
    const pkgPath = path.join(dir, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        if (typeof pkg?.name === "string") pkgName = pkg.name.trim();
        if (typeof pkg?.version === "string") pkgVersion = pkg.version.trim();
      } catch {}
    }

    return { repo: `${owner}/${name}`, ref, pkgName, pkgVersion };
  } catch {
    return null;
  }
}

export function extractDeployUrlFromOutput(stdout, fallbackUrl = "") {
  const text = String(stdout || "");
  const liveMatch = /live at:\s*(https?:\/\/[^\s"'<>]+)/i.exec(text);
  if (liveMatch) return liveMatch[1].replace(/[.,;)]+$/, "");
  const hostMatch = /(https?:\/\/[^\s"'<>]*(?:pages\.dev|pm\.eli\.gift|npmjs\.com|eli\.gift|wisp\.baby)[^\s"'<>]*)/i.exec(
    text
  );
  if (hostMatch) return hostMatch[1].replace(/[.,;)]+$/, "");
  return sanitizeUrl(fallbackUrl);
}

export async function createGithubDeployment({
  repo,
  ref,
  environment = "production",
  environmentUrl = "",
  logUrl = "",
  description = "",
  state = "success",
  payload = {},
  autoInactive = true,
  transientEnvironment = false,
  productionEnvironment = undefined,
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
  execImpl = execFileAsync,
} = {}) {
  const validRepo = assertAllowedRepo(repo);
  const validRef = String(ref || "").trim();
  if (!validRef) throw new Error("ref is required for GitHub deployment");

  const meta = DEFAULT_REPO_DEPLOY_META[validRepo.toLowerCase()] || null;
  const envName = sanitizeAscii(String(environment || meta?.environment || "production").trim() || "production");
  const resolvedUrl = sanitizeUrl(environmentUrl) || (envName === "pm.eli.gift" && meta?.pmUrl ? meta.pmUrl : meta?.url || "");
  const resolvedLogUrl = sanitizeUrl(logUrl);
  const safeState = VALID_STATES.has(String(state || "").toLowerCase())
    ? String(state).toLowerCase()
    : "success";
  const safeDesc = sanitizeDescription(description || `holyWisp deployment to ${envName}`);
  const isProd =
    typeof productionEnvironment === "boolean"
      ? productionEnvironment
      : envName === "production" || envName === "pm.eli.gift" || envName === "npm";

  const cleanPayload = redactPayloadValue({
    source: "holywisp",
    ...(payload && typeof payload === "object" ? payload : {}),
  });

  const deployBody = {
    ref: validRef,
    environment: envName,
    description: safeDesc,
    auto_merge: false,
    required_contexts: [],
    transient_environment: Boolean(transientEnvironment),
    production_environment: isProd,
    payload: cleanPayload,
  };

  const cfg = ghAppConfig === undefined ? loadGhAppConfig() : ghAppConfig;
  const useApp = Boolean(cfg && cfg.configured);

  let deploymentData;
  if (useApp) {
    deploymentData = await ghAppRequest({
      repo: validRepo,
      method: "POST",
      endpoint: `/repos/${validRepo}/deployments`,
      body: deployBody,
      config: cfg,
    });
  } else {
    const { stdout } = await execImpl(
      "gh",
      ["api", "-X", "POST", `repos/${validRepo}/deployments`, "--input", "-"],
      { input: JSON.stringify(deployBody), timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
    );
    deploymentData = JSON.parse(stdout || "{}");
  }

  const deploymentId = deploymentData?.id;
  if (!deploymentId) {
    throw new Error(`GitHub did not return a deployment id for ${validRepo}`);
  }

  const statusBody = {
    state: safeState,
    environment: envName,
    description: safeDesc,
    auto_inactive: Boolean(autoInactive),
  };
  if (resolvedUrl) statusBody.environment_url = resolvedUrl;
  if (resolvedLogUrl) statusBody.log_url = resolvedLogUrl;

  let statusData;
  if (useApp) {
    statusData = await ghAppRequest({
      repo: validRepo,
      method: "POST",
      endpoint: `/repos/${validRepo}/deployments/${deploymentId}/statuses`,
      body: statusBody,
      config: cfg,
    });
  } else {
    const { stdout } = await execImpl(
      "gh",
      ["api", "-X", "POST", `repos/${validRepo}/deployments/${deploymentId}/statuses`, "--input", "-"],
      { input: JSON.stringify(statusBody), timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
    );
    statusData = JSON.parse(stdout || "{}");
  }

  return {
    ok: true,
    repo: validRepo,
    ref: validRef,
    environment: envName,
    environmentUrl: resolvedUrl,
    state: safeState,
    deploymentId,
    statusId: statusData?.id || null,
    authMode: useApp ? "github-app" : "gh-cli",
  };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      out[arg.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      out[arg.slice(2)] = true;
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  let repo = args.repo || "";
  let ref = args.ref || "";
  let pkgName = args.pkg || "";
  let pkgVersion = args.version || "";

  if (args.dir && (!repo || !ref)) {
    const info = await resolveRepoFromGitDir(args.dir);
    if (info) {
      repo = repo || info.repo;
      ref = ref || info.ref;
      pkgName = pkgName || info.pkgName;
      pkgVersion = pkgVersion || info.pkgVersion;
    }
  }

  const payload = {};
  if (args.kind) payload.kind = String(args.kind);
  if (pkgName) payload.package = String(pkgName);
  if (pkgVersion) payload.version = String(pkgVersion);

  try {
    const result = await createGithubDeployment({
      repo,
      ref,
      environment: args.env || "production",
      environmentUrl: args.url || "",
      logUrl: args["log-url"] || "",
      state: args.state || "success",
      description: args.desc || "",
      payload,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: sanitizeAscii(String(err?.message || err)) })}\n`);
    process.exit(1);
  }
}
