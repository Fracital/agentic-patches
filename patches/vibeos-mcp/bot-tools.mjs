import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadGhAppConfig, ghAppApiRequest } from "../../tools/gh-app-auth.mjs";
import { createGithubDeployment } from "../../tools/gh-deployments.mjs";
import {
  redactDiffSecrets,
  sanitizeAscii,
  REPO_OWNER_AGENT_MAP,
  resolveOwnerAgentForRepo,
  postNonBlockingCommitStatus,
  postAuditCheckRun,
  postCommitSignoffComment,
  postPrAuditCommentAndCheckWorkflows,
} from "../../tools/cos-github-auditor.mjs";

const execFileAsync = promisify(execFile);

export const ALLOWED_GITHUB_OWNERS = Object.freeze(["fracital", "e9x", "y9x", "aireplacedu"]);
const ALLOWED_OWNER_SET = new Set(ALLOWED_GITHUB_OWNERS);
const REPO_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/;
const SHA_RE = /^[0-9a-fA-F]{7,40}$/;

export const DEFAULT_ACTIVE_REPOS = Object.freeze([
  "Fracital/holyWisp",
  "Fracital/powerMouse",
  "Fracital/vibeos",
  "Fracital/KrunkNative",
  "Fracital/CantSeeGravity",
  "Fracital/agentic-patches",
  "Fracital/infra",
]);

const DEFAULT_AUDIT_LOG_PATH = path.join(os.homedir(), ".local", "state", "vibeos-mcp", "bot-audit.jsonl");
const AGY_AGENTS_BIN = "/home/dev/bin/agy-agents";
const HW_CI_PUBLIC_URL = "https://ci.eli.gift";

export function assertAllowedRepo(repo) {
  const s = String(repo || "").trim();
  const m = REPO_RE.exec(s);
  if (!m) {
    throw new Error(`Invalid repository name: ${s}`);
  }
  const owner = m[1].toLowerCase();
  const name = m[2];
  if (name === "." || name === ".." || m[1] === "." || m[1] === "..") {
    throw new Error(`Invalid repository path segment: ${s}`);
  }
  if (!ALLOWED_OWNER_SET.has(owner)) {
    throw new Error(
      `Repository owner '${m[1]}' is not allowlisted (allowed: ${ALLOWED_GITHUB_OWNERS.join(", ")})`
    );
  }
  return s;
}

const EXTRA_SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
];

export function redactText(text, maxLen = 65000) {
  let out = String(text ?? "");
  for (const re of EXTRA_SECRET_PATTERNS) {
    out = out.replace(re, (match, prefix) =>
      typeof prefix === "string" && prefix.toLowerCase().startsWith("bearer")
        ? `${prefix}[REDACTED]`
        : "[REDACTED_SECRET]"
    );
  }
  out = redactDiffSecrets(out, maxLen);
  return sanitizeAscii(out);
}

export function appendBotAuditLog(entry, logPath = DEFAULT_AUDIT_LOG_PATH) {
  try {
    const dir = path.dirname(logPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const row = JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n";
    fs.appendFileSync(logPath, row, { mode: 0o600 });
  } catch {}
}

export function assertOwnerVida(auth) {
  if (!auth || auth.verifiedOwner !== true || String(auth.owner || "").trim().toLowerCase() !== "vida") {
    throw new Error("Forbidden: direct Antigravity session access is restricted to owner vida only");
  }
}

function resolveAgentTarget(rawTarget) {
  const target = String(rawTarget || "").trim();
  if (!target) return "";
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRe.test(target)) return target;
  const parts = target.toLowerCase().split("/");
  const shortName = parts[parts.length - 1] || "";
  if (shortName && REPO_OWNER_AGENT_MAP[shortName]) {
    return REPO_OWNER_AGENT_MAP[shortName];
  }
  return target;
}

export const BOT_AND_AGENT_TOOL_DEFS = [
  {
    name: "gh_bot_status",
    description:
      "Check standalone holywisp-ci GitHub App bot status, active auth mode (github-app or gh-cli fallback), allowlisted orgs, and setup URL.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "gh_bot_post_comment",
    description:
      "Post a comment or reply on an allowlisted GitHub commit, PR/issue, or PR review comment as holywisp[bot] (with gh CLI fallback if App is not yet registered). Redacts secrets and enforces plain ASCII.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Allowlisted owner/repo (Fracital, e9x, y9x, aireplacedu)." },
        body: { type: "string", description: "Comment text (markdown allowed; secrets redacted automatically)." },
        sha: { type: "string", description: "Commit SHA (7-40 hex) for a commit comment." },
        pr_number: { type: "integer", description: "PR or issue number for an issue/PR comment or review reply." },
        reply_to_comment_id: { type: "integer", description: "Optional PR review comment ID to reply to directly." },
        model_label: { type: "string", description: "Optional model label for structured sign-off comments." },
        verdict: { type: "string", description: "Optional verdict (APPROVED, APPROVED_WITH_NOTES, NEEDS_ATTENTION)." },
      },
      required: ["repo", "body"],
    },
  },
  {
    name: "gh_bot_post_check",
    description:
      "Post a non-blocking GitHub Check Run ('holyWisp AI Audit', conclusion success or neutral) and/or Commit Status ('chatgpt-audit/signoff', state success or pending) on an allowlisted repo commit.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Allowlisted owner/repo." },
        sha: { type: "string", description: "Commit SHA (7-40 hex)." },
        verdict: { type: "string", description: "APPROVED, APPROVED_WITH_NOTES, or NEEDS_ATTENTION." },
        summary: { type: "string", description: "Short summary text." },
        insights: { type: "array", items: { type: "string" }, description: "Optional list of bullet insights." },
        model_label: { type: "string", description: "Exact model label (e.g. 'ChatGPT 6.2 Sol')." },
        ci_url: { type: "string", description: "Optional details URL." },
        status_state: { type: "string", description: "success (default) or pending. Never failure." },
        post_check_run: { type: "boolean", description: "Post GitHub Check Run when GitHub App is configured. Default true." },
        post_status: { type: "boolean", description: "Post Commit Status. Default true." },
      },
      required: ["repo", "sha"],
    },
  },
  {
    name: "gh_bot_workflow",
    description:
      "Standalone CI and GitHub Actions workflow control for allowlisted repos: list_runs, rerun_failed, or dispatch (supports GitHub Actions and holywisp-ci).",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list_runs", "rerun_failed", "dispatch"] },
        repo: { type: "string", description: "Allowlisted owner/repo." },
        run_id: { type: "integer", description: "GitHub Actions run ID for rerun_failed." },
        sha: { type: "string", description: "Optional commit SHA to look up failed runs for rerun_failed." },
        workflow: { type: "string", description: "Workflow filename or ID for GitHub workflow_dispatch." },
        ref: { type: "string", description: "Branch/ref for dispatch. Default main." },
        inputs: { type: "object", description: "Optional workflow_dispatch inputs object." },
        target: { type: "string", enum: ["github", "holywisp-ci", "both"], description: "Target CI system. Default both for list_runs, github for rerun/dispatch." },
      },
      required: ["action", "repo"],
    },
  },
  {
    name: "gh_bot_audit_batch",
    description:
      "Fetch a structured multi-repo audit snapshot (recent commits, open PRs, CI status, optional capped redacted diffs) in one call so ChatGPT can drive large-scale audits and post sign-offs/replies.",
    inputSchema: {
      type: "object",
      properties: {
        repos: { type: "array", items: { type: "string" }, description: "Allowlisted owner/repo list. Defaults to active Fracital repos." },
        recent_commits: { type: "integer", description: "Commits per repo (1-15). Default 5." },
        include_open_prs: { type: "boolean", description: "Include open PRs. Default true." },
        include_diffs: { type: "boolean", description: "Include capped redacted commit patches. Default false." },
        include_ci_status: { type: "boolean", description: "Include latest GitHub Actions + holywisp-ci status. Default true." },
        max_diff_chars: { type: "integer", description: "Max diff characters per commit when include_diffs=true. Default 4000." },
      },
    },
  },
  {
    name: "gh_bot_read_ci",
    description:
      "Read a holywisp-ci or GitHub Actions CI run (metadata, failed step, redacted log tail, and failing commit diff) in a single call so ChatGPT can diagnose failures and reply directly as holywisp-bot[bot].",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Allowlisted owner/repo (required for GitHub Actions runs or when run_id is omitted)." },
        run_id: { type: "string", description: "Optional holywisp-ci run ID (e.g. 6b2ecdab-c54e) or numeric GitHub Actions run ID." },
        sha: { type: "string", description: "Optional commit SHA override for fetching the commit diff." },
        log_lines: { type: "integer", description: "Number of trailing log lines to return (1-200). Default 80." },
        include_diff: { type: "boolean", description: "Include capped redacted commit diff. Default true." },
        max_diff_chars: { type: "integer", description: "Max diff characters when include_diff=true. Default 6000." },
      },
    },
  },
  {
    name: "agy_agents_list",
    description: "List active Antigravity agent conversations across projects on devbox via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {
        running_only: { type: "boolean", description: "Return only RUNNING agents. Default false." },
        project: { type: "string", description: "Optional project name filter." },
      },
    },
  },
  {
    name: "agy_agents_get",
    description: "Inspect a specific Antigravity agent conversation by ID or title via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Conversation ID or title." },
      },
      required: ["target"],
    },
  },
  {
    name: "agy_agents_send",
    description: "Send a targeted message to one Antigravity agent conversation via agy-agents and record an audit log entry.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Exact conversation ID or unambiguous title." },
        message: { type: "string", description: "Message text (plain ASCII, secrets redacted)." },
        title: { type: "string", description: "Optional sender label. Default 'ChatGPT'." },
      },
      required: ["target", "message"],
    },
  },
  {
    name: "agy_agents_broadcast",
    description:
      "Send targeted messages to an explicit list of Antigravity agent conversations (max 10 per call, never blind @all).",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: 10,
          items: {
            type: "object",
            properties: {
              target: { type: "string" },
              message: { type: "string" },
            },
            required: ["target", "message"],
          },
          description: "Array of {target, message} pairs (max 10).",
        },
        title: { type: "string", description: "Optional sender label. Default 'ChatGPT'." },
      },
      required: ["items"],
    },
  },
  {
    name: "gh_bot_dispatch_followups",
    description:
      "Fan out 1-5 self-contained follow-up verification, test, fix, or deep_inspect tasks from a ChatGPT audit directly to the owning Antigravity agent(s) on devbox.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Allowlisted owner/repo." },
        sha: { type: "string", description: "Optional commit SHA." },
        tasks: {
          type: "array",
          maxItems: 5,
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["verify", "test", "fix", "deep_inspect"] },
              title: { type: "string" },
              target_agent: { type: "string", description: "Conversation ID or repo name (defaults to repo owner agent)." },
              prompt: { type: "string", description: "Self-contained follow-up prompt naming exact files, lines, and verification commands." },
            },
            required: ["prompt"],
          },
          description: "1-5 follow-up tasks to dispatch.",
        },
      },
      required: ["repo", "tasks"],
    },
  },
  {
    name: "gh_bot_record_deployment",
    description:
      "Record a Wrangler-style GitHub Deployment and status with live public URL and metadata on an allowlisted repo commit (for holyWisp deploys, npm publishes, Cloudflare Pages, and pm.eli.gift package deployments).",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Allowlisted owner/repo (Fracital, e9x, y9x, aireplacedu)." },
        ref: { type: "string", description: "Git commit SHA, branch, or tag deployed." },
        environment: { type: "string", description: "Environment name (e.g. production, pm.eli.gift, npm, cloudflare-pages, github-release)." },
        environment_url: { type: "string", description: "Public or private live deployment URL." },
        log_url: { type: "string", description: "Optional build/deploy log URL." },
        state: {
          type: "string",
          enum: ["error", "failure", "inactive", "in_progress", "queued", "pending", "success"],
          description: "Deployment status state. Default 'success'.",
        },
        description: { type: "string", description: "Short deployment summary (capped at 140 ASCII chars)." },
        kind: { type: "string", description: "Deployment kind metadata (e.g. deploy, npm, pm-deploy, pages, gh-release)." },
        package_name: { type: "string", description: "Optional published package name metadata." },
        version: { type: "string", description: "Optional published package/release version metadata." },
        metadata: { type: "object", description: "Optional additional metadata fields (secrets redacted)." },
      },
      required: ["repo", "ref"],
    },
  },
];

const BOT_TOOL_NAMES = new Set(BOT_AND_AGENT_TOOL_DEFS.map((t) => t.name));

export function isBotOrAgentTool(name) {
  return BOT_TOOL_NAMES.has(name);
}

async function ghGetJson(repo, endpoint, { appCfg, ghAppRequest, execImpl }) {
  if (appCfg && appCfg.configured) {
    return ghAppRequest({ repo, method: "GET", endpoint, config: appCfg });
  }
  const { stdout } = await execImpl("gh", ["api", endpoint], {
    timeout: 20_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout || "{}");
}

async function fetchHolywispCiRuns({ fetchImpl = globalThis.fetch } = {}) {
  try {
    const res = await fetchImpl(`${HW_CI_PUBLIC_URL}/api/runs`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return { ok: false, status: res.status, runs: [] };
    const data = await res.json();
    const runs = Array.isArray(data) ? data : Array.isArray(data?.runs) ? data.runs : [];
    return { ok: true, runs };
  } catch (err) {
    return { ok: false, error: sanitizeAscii(String(err?.message || err)), runs: [] };
  }
}

export async function handleBotOrAgentTool(name, args = {}, deps = {}) {
  const execImpl = deps.execImpl || execFileAsync;
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const ghAppRequest = deps.ghAppRequest || ghAppApiRequest;
  const appCfg = deps.ghAppConfig === undefined ? loadGhAppConfig() : deps.ghAppConfig;
  const logPath = deps.auditLogPath || DEFAULT_AUDIT_LOG_PATH;
  const useApp = Boolean(appCfg && appCfg.configured);

  switch (name) {
    case "gh_bot_status": {
      return {
        ok: true,
        authMode: useApp ? "github-app" : "gh-cli",
        appId: useApp ? appCfg.appId : null,
        appSlug: useApp ? appCfg.appSlug : null,
        allowedOrgs: [...ALLOWED_GITHUB_OWNERS],
        setupUrl: `${HW_CI_PUBLIC_URL}/github/app/setup`,
      };
    }

    case "gh_bot_post_comment": {
      const repo = assertAllowedRepo(args.repo);
      const rawBody = redactText(args.body);
      if (!rawBody.trim()) throw new Error("body must not be empty");
      const sha = args.sha ? String(args.sha).trim() : "";
      const prNumber = args.pr_number !== undefined ? Number(args.pr_number) : 0;
      const replyToId = args.reply_to_comment_id !== undefined ? Number(args.reply_to_comment_id) : 0;

      if (replyToId > 0 && prNumber > 0) {
        const endpoint = `repos/${repo}/pulls/${prNumber}/comments/${replyToId}/replies`;
        let data;
        if (useApp) {
          data = await ghAppRequest({ repo, method: "POST", endpoint, body: { body: rawBody }, config: appCfg });
        } else {
          const { stdout } = await execImpl(
            "gh",
            ["api", "-X", "POST", endpoint, "-f", `body=${rawBody}`],
            { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
          );
          data = JSON.parse(stdout || "{}");
        }
        appendBotAuditLog({ tool: name, repo, prNumber, replyToId, ok: true, authMode: useApp ? "github-app" : "gh-cli" }, logPath);
        return { ok: true, htmlUrl: data?.html_url || "", authMode: useApp ? "github-app" : "gh-cli" };
      }

      if (prNumber > 0) {
        const res = await postPrAuditCommentAndCheckWorkflows({
          repo,
          prNumber,
          headSha: sha || "",
          verdict: args.verdict || "APPROVED_WITH_NOTES",
          modelLabel: args.model_label || "ChatGPT",
          summary: rawBody,
          execImpl,
          ghAppConfig: appCfg,
          ghAppRequest,
        });
        appendBotAuditLog({ tool: name, repo, prNumber, ok: Boolean(res.ok), authMode: res.authMode }, logPath);
        return res;
      }

      if (sha) {
        if (!SHA_RE.test(sha)) throw new Error(`Invalid commit SHA: ${sha}`);
        const res = await postCommitSignoffComment({
          repo,
          sha,
          verdict: args.verdict || "APPROVED_WITH_NOTES",
          modelLabel: args.model_label || "ChatGPT",
          summary: rawBody,
          execImpl,
          ghAppConfig: appCfg,
          ghAppRequest,
        });
        appendBotAuditLog({ tool: name, repo, sha, ok: Boolean(res.ok), authMode: res.authMode }, logPath);
        return res;
      }

      throw new Error("Provide sha (commit comment) or pr_number (PR/issue comment or reply)");
    }

    case "gh_bot_post_check": {
      const repo = assertAllowedRepo(args.repo);
      const sha = String(args.sha || "").trim();
      if (!SHA_RE.test(sha)) throw new Error(`Invalid commit SHA: ${sha}`);
      const verdict = args.verdict || "APPROVED_WITH_NOTES";
      const modelLabel = redactText(args.model_label || "ChatGPT", 120);
      const summary = redactText(args.summary || `Non-blocking audit by ${modelLabel}.`, 65000);
      const insights = Array.isArray(args.insights) ? args.insights.slice(0, 20).map((i) => redactText(i, 500)) : [];
      const ciUrl = args.ci_url ? String(args.ci_url).trim() : "";
      const safeState = args.status_state === "pending" ? "pending" : "success";

      const result = { ok: true, repo, sha, authMode: useApp ? "github-app" : "gh-cli" };
      if (args.post_status !== false) {
        result.status = await postNonBlockingCommitStatus({
          repo,
          sha,
          verdict,
          modelLabel,
          summary,
          targetUrl: ciUrl,
          state: safeState,
          execImpl,
          ghAppConfig: appCfg,
          ghAppRequest,
        });
      }
      if (args.post_check_run !== false) {
        result.checkRun = await postAuditCheckRun({
          repo,
          sha,
          verdict,
          modelLabel,
          summary,
          insights,
          ciUrl,
          ghAppConfig: appCfg,
          ghAppRequest,
        });
      }
      appendBotAuditLog({ tool: name, repo, sha, verdict, authMode: result.authMode, ok: true }, logPath);
      return result;
    }

    case "gh_bot_workflow": {
      const repo = assertAllowedRepo(args.repo);
      const action = String(args.action || "").trim();
      const target = String(args.target || (action === "list_runs" ? "both" : "github"));

      if (action === "list_runs") {
        const out = { ok: true, repo, githubRuns: [], holywispRuns: [] };
        if (target === "github" || target === "both") {
          const data = await ghGetJson(repo, `repos/${repo}/actions/runs?per_page=15`, {
            appCfg,
            ghAppRequest,
            execImpl,
          });
          const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
          out.githubRuns = runs.map((r) => ({
            id: r.id,
            name: r.name,
            branch: r.head_branch,
            sha: String(r.head_sha || "").slice(0, 7),
            status: r.status,
            conclusion: r.conclusion,
            url: r.html_url,
          }));
        }
        if (target === "holywisp-ci" || target === "both") {
          const hw = await fetchHolywispCiRuns({ fetchImpl });
          const lc = repo.toLowerCase();
          out.holywispRuns = hw.runs
            .filter((r) => String(r?.repo || "").toLowerCase() === lc)
            .slice(0, 15)
            .map((r) => ({
              id: r.id,
              branch: r.branch,
              sha: String(r.sha || "").slice(0, 7),
              state: r.state || r.status,
              conclusion: r.conclusion,
              url: r.url || (r.id ? `${HW_CI_PUBLIC_URL}/runs/${r.id}` : ""),
            }));
        }
        return out;
      }

      if (action === "rerun_failed") {
        let runId = args.run_id ? Number(args.run_id) : 0;
        if (!runId && args.sha) {
          if (!SHA_RE.test(String(args.sha).trim())) throw new Error(`Invalid commit SHA: ${args.sha}`);
          const data = await ghGetJson(
            repo,
            `repos/${repo}/actions/runs?head_sha=${encodeURIComponent(String(args.sha).trim())}`,
            { appCfg, ghAppRequest, execImpl }
          );
          const failed = (data?.workflow_runs || []).find((r) => r.conclusion === "failure");
          runId = failed?.id || 0;
        }
        if (!runId) throw new Error("No failed runId found to rerun");
        if (useApp) {
          await ghAppRequest({
            repo,
            method: "POST",
            endpoint: `repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`,
            config: appCfg,
          });
        } else {
          await execImpl("gh", ["run", "rerun", String(runId), "--failed", "-R", repo], { timeout: 20_000 });
        }
        appendBotAuditLog({ tool: name, action, repo, runId, ok: true }, logPath);
        return { ok: true, repo, runId, reran: true, authMode: useApp ? "github-app" : "gh-cli" };
      }

      if (action === "dispatch") {
        const ref = String(args.ref || "main").trim();
        const workflow = String(args.workflow || "").trim();
        if (!workflow) throw new Error("workflow filename or ID is required for dispatch");
        const inputs = args.inputs && typeof args.inputs === "object" ? args.inputs : undefined;
        if (useApp) {
          await ghAppRequest({
            repo,
            method: "POST",
            endpoint: `repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
            body: inputs ? { ref, inputs } : { ref },
            config: appCfg,
          });
        } else {
          const ghArgs = ["workflow", "run", workflow, "-R", repo, "--ref", ref];
          if (inputs) {
            for (const [k, v] of Object.entries(inputs)) {
              ghArgs.push("-f", `${k}=${String(v)}`);
            }
          }
          await execImpl("gh", ghArgs, { timeout: 20_000 });
        }
        appendBotAuditLog({ tool: name, action, repo, workflow, ref, ok: true }, logPath);
        return { ok: true, repo, workflow, ref, dispatched: true, authMode: useApp ? "github-app" : "gh-cli" };
      }

      throw new Error(`Unsupported workflow action: ${action}`);
    }

    case "gh_bot_audit_batch": {
      const repoList = Array.isArray(args.repos) && args.repos.length > 0 ? args.repos : [...DEFAULT_ACTIVE_REPOS];
      const safeRepos = repoList.slice(0, 15).map(assertAllowedRepo);
      const limitCommits = Math.min(15, Math.max(1, Number(args.recent_commits ?? 5)));
      const includePrs = args.include_open_prs !== false;
      const includeDiffs = Boolean(args.include_diffs);
      const includeCi = args.include_ci_status !== false;
      const maxDiffChars = Math.min(12000, Math.max(500, Number(args.max_diff_chars ?? 4000)));

      const hwRunsRes = includeCi ? await fetchHolywispCiRuns({ fetchImpl }) : { ok: false, runs: [] };
      const results = [];

      for (const repo of safeRepos) {
        const entry = { repo, commits: [], openPrs: [], ci: {} };
        try {
          const commits = await ghGetJson(repo, `repos/${repo}/commits?per_page=${limitCommits}`, {
            appCfg,
            ghAppRequest,
            execImpl,
          });
          const list = Array.isArray(commits) ? commits : [];
          for (const c of list) {
            const cObj = {
              sha: c.sha,
              shortSha: String(c.sha || "").slice(0, 7),
              author: c?.commit?.author?.name || c?.author?.login || "",
              message: String(c?.commit?.message || "").split("\n")[0],
              date: c?.commit?.author?.date || "",
            };
            if (includeDiffs && c.sha) {
              try {
                const detail = await ghGetJson(repo, `repos/${repo}/commits/${c.sha}`, {
                  appCfg,
                  ghAppRequest,
                  execImpl,
                });
                const files = Array.isArray(detail?.files) ? detail.files : [];
                const rawDiff = files.map((f) => `--- ${f.filename}\n${f.patch || ""}`).join("\n");
                cObj.diff = redactText(rawDiff, maxDiffChars);
              } catch {}
            }
            entry.commits.push(cObj);
          }
        } catch (err) {
          entry.commitsError = sanitizeAscii(String(err?.message || err));
        }

        if (includePrs) {
          try {
            const prs = await ghGetJson(repo, `repos/${repo}/pulls?state=open&per_page=10`, {
              appCfg,
              ghAppRequest,
              execImpl,
            });
            entry.openPrs = (Array.isArray(prs) ? prs : []).map((p) => ({
              number: p.number,
              title: p.title,
              author: p.user?.login || "",
              headSha: p.head?.sha || "",
              headRef: p.head?.ref || "",
              url: p.html_url || "",
            }));
          } catch (err) {
            entry.prsError = sanitizeAscii(String(err?.message || err));
          }
        }

        if (includeCi) {
          const lc = repo.toLowerCase();
          entry.ci.holywisp = hwRunsRes.runs
            .filter((r) => String(r?.repo || "").toLowerCase() === lc)
            .slice(0, 3)
            .map((r) => ({ id: r.id, branch: r.branch, sha: String(r.sha || "").slice(0, 7), state: r.state || r.status }));
          try {
            const gh = await ghGetJson(repo, `repos/${repo}/actions/runs?per_page=3`, {
              appCfg,
              ghAppRequest,
              execImpl,
            });
            entry.ci.github = (Array.isArray(gh?.workflow_runs) ? gh.workflow_runs : []).map((r) => ({
              id: r.id,
              name: r.name,
              branch: r.head_branch,
              status: r.status,
              conclusion: r.conclusion,
            }));
          } catch {}
        }

        results.push(entry);
      }

      return { ok: true, authMode: useApp ? "github-app" : "gh-cli", repoCount: results.length, repos: results };
    }

    case "gh_bot_read_ci": {
      const rawRunId = args.run_id !== undefined && args.run_id !== null ? String(args.run_id).trim() : "";
      const repo = args.repo ? assertAllowedRepo(args.repo) : "";
      const logLines = Math.min(200, Math.max(1, Number(args.log_lines ?? 80)));
      const includeDiff = args.include_diff !== false;
      const maxDiffChars = Math.min(20000, Math.max(500, Number(args.max_diff_chars ?? 6000)));
      const isGhNumeric = /^\d+$/.test(rawRunId);

      const tail = (txt) => {
        const lines = redactText(txt || "", 65000).split(/\r?\n/);
        return lines.slice(-logLines).join("\n");
      };

      let resolvedRepo = repo;
      let resolvedSha = args.sha ? String(args.sha).trim() : "";
      let resolvedRunId = rawRunId;
      let source = "";
      let status = "";
      let failedStep = "";
      let url = "";
      let logTail = "";

      if (rawRunId && !isGhNumeric) {
        source = "holywisp-ci";
        const hw = await fetchHolywispCiRuns({ fetchImpl });
        const match = hw.runs.find((r) => String(r?.id || "") === rawRunId);
        if (match) {
          if (!resolvedRepo && match.repo) {
            try {
              resolvedRepo = assertAllowedRepo(match.repo);
            } catch {}
          }
          if (!resolvedSha && match.sha) resolvedSha = String(match.sha);
          status = String(match.conclusion || match.state || match.status || "");
          failedStep = String(match.failedStep || match.step || "");
          url = match.url || `${HW_CI_PUBLIC_URL}/runs/${rawRunId}`;
        } else {
          url = `${HW_CI_PUBLIC_URL}/runs/${rawRunId}`;
        }
        try {
          const { stdout, stderr } = await execImpl("/home/dev/.local/bin/holywisp", ["ci", "logs", rawRunId], {
            timeout: 15_000,
            maxBuffer: 4 * 1024 * 1024,
          });
          logTail = tail(stdout || stderr || "");
        } catch (err) {
          logTail = tail(err?.stdout || err?.stderr || String(err?.message || err));
        }
      } else if (isGhNumeric) {
        if (!repo) throw new Error("repo is required for numeric GitHub Actions run_id");
        source = "github-actions";
        try {
          const runData = await ghGetJson(repo, `repos/${repo}/actions/runs/${rawRunId}`, {
            appCfg,
            ghAppRequest,
            execImpl,
          });
          if (!resolvedSha && runData?.head_sha) resolvedSha = String(runData.head_sha);
          status = String(runData?.conclusion || runData?.status || "");
          url = String(runData?.html_url || "");
        } catch {}
        try {
          const jobsData = await ghGetJson(repo, `repos/${repo}/actions/runs/${rawRunId}/jobs`, {
            appCfg,
            ghAppRequest,
            execImpl,
          });
          const jobs = Array.isArray(jobsData?.jobs) ? jobsData.jobs : [];
          const badJob = jobs.find((j) => j.conclusion === "failure");
          if (badJob) {
            const badStep = (badJob.steps || []).find((s) => s.conclusion === "failure");
            failedStep = badStep ? `${badJob.name} / ${badStep.name}` : badJob.name;
          }
        } catch {}
        try {
          const { stdout, stderr } = await execImpl(
            "gh",
            ["run", "view", rawRunId, "--log-failed", "-R", repo],
            { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }
          );
          logTail = tail(stdout || stderr || "");
        } catch (err) {
          logTail = tail(err?.stdout || err?.stderr || String(err?.message || err));
        }
      } else {
        if (!repo) throw new Error("Provide run_id or repo");
        const lc = repo.toLowerCase();
        const hw = await fetchHolywispCiRuns({ fetchImpl });
        const hwRepoRuns = hw.runs.filter((r) => String(r?.repo || "").toLowerCase() === lc);
        const hwPick = hwRepoRuns.find((r) => (r.conclusion || r.state) === "failure") || hwRepoRuns[0];
        if (hwPick) {
          source = "holywisp-ci";
          resolvedRunId = String(hwPick.id || "");
          if (!resolvedSha && hwPick.sha) resolvedSha = String(hwPick.sha);
          status = String(hwPick.conclusion || hwPick.state || hwPick.status || "");
          failedStep = String(hwPick.failedStep || hwPick.step || "");
          url = hwPick.url || (resolvedRunId ? `${HW_CI_PUBLIC_URL}/runs/${resolvedRunId}` : "");
          if (resolvedRunId) {
            try {
              const { stdout, stderr } = await execImpl(
                "/home/dev/.local/bin/holywisp",
                ["ci", "logs", resolvedRunId],
                { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }
              );
              logTail = tail(stdout || stderr || "");
            } catch {}
          }
        } else {
          source = "github-actions";
          const data = await ghGetJson(repo, `repos/${repo}/actions/runs?per_page=10`, {
            appCfg,
            ghAppRequest,
            execImpl,
          });
          const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
          const ghPick = runs.find((r) => r.conclusion === "failure") || runs[0];
          if (ghPick) {
            resolvedRunId = String(ghPick.id || "");
            if (!resolvedSha && ghPick.head_sha) resolvedSha = String(ghPick.head_sha);
            status = String(ghPick.conclusion || ghPick.status || "");
            url = String(ghPick.html_url || "");
          }
        }
      }

      let commit = null;
      let diff = "";
      if (includeDiff && resolvedRepo && resolvedSha && SHA_RE.test(resolvedSha)) {
        try {
          const detail = await ghGetJson(resolvedRepo, `repos/${resolvedRepo}/commits/${resolvedSha}`, {
            appCfg,
            ghAppRequest,
            execImpl,
          });
          commit = {
            sha: resolvedSha,
            author: detail?.commit?.author?.name || detail?.author?.login || "",
            message: String(detail?.commit?.message || "").split("\n")[0],
          };
          const files = Array.isArray(detail?.files) ? detail.files : [];
          diff = redactText(
            files.map((f) => `--- ${f.filename}\n${f.patch || ""}`).join("\n"),
            maxDiffChars
          );
        } catch {}
      }

      return {
        ok: true,
        authMode: useApp ? "github-app" : "gh-cli",
        source,
        repo: resolvedRepo,
        runId: resolvedRunId,
        sha: resolvedSha,
        status,
        failedStep,
        url,
        logTail,
        commit,
        diff,
      };
    }

    case "agy_agents_list": {
      assertOwnerVida(deps.auth);
      const cliArgs = ["list", "--json"];
      if (args.running_only) cliArgs.push("--running");
      if (args.project) cliArgs.push("--project", String(args.project).trim());
      const { stdout } = await execImpl(AGY_AGENTS_BIN, cliArgs, { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 });
      return { ok: true, agents: JSON.parse(stdout || "[]") };
    }

    case "agy_agents_get": {
      assertOwnerVida(deps.auth);
      const target = resolveAgentTarget(args.target);
      if (!target) throw new Error("target is required");
      const { stdout } = await execImpl(AGY_AGENTS_BIN, ["get", target], {
        timeout: 15_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      return { ok: true, target, output: sanitizeAscii(stdout) };
    }

    case "agy_agents_send": {
      assertOwnerVida(deps.auth);
      const target = resolveAgentTarget(args.target);
      if (!target) throw new Error("target is required");
      const message = redactText(args.message, 16000);
      if (!message.trim()) throw new Error("message must not be empty");
      const title = redactText(args.title || "ChatGPT", 64);
      const { stdout } = await execImpl(
        AGY_AGENTS_BIN,
        ["send", "--raw", "--title", title, target, message],
        { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
      );
      appendBotAuditLog({ tool: name, target, title, len: message.length, ok: true }, logPath);
      return { ok: true, target, output: sanitizeAscii(stdout).trim() };
    }

    case "agy_agents_broadcast": {
      assertOwnerVida(deps.auth);
      const items = Array.isArray(args.items) ? args.items : [];
      if (items.length === 0) throw new Error("items must be a non-empty array");
      if (items.length > 10) throw new Error("Maximum 10 targets per broadcast call");
      const title = redactText(args.title || "ChatGPT", 64);
      const results = [];
      for (const item of items) {
        const target = resolveAgentTarget(item?.target);
        const message = redactText(item?.message || "", 16000);
        if (!target || !message.trim()) {
          results.push({ target, ok: false, error: "missing target or message" });
          continue;
        }
        try {
          const { stdout } = await execImpl(
            AGY_AGENTS_BIN,
            ["send", "--raw", "--title", title, target, message],
            { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
          );
          results.push({ target, ok: true, output: sanitizeAscii(stdout).trim() });
          appendBotAuditLog({ tool: name, target, title, len: message.length, ok: true }, logPath);
        } catch (err) {
          results.push({ target, ok: false, error: sanitizeAscii(String(err?.message || err)) });
        }
      }
      return { ok: results.every((r) => r.ok), count: results.length, results };
    }

    case "gh_bot_dispatch_followups": {
      assertOwnerVida(deps.auth);
      const repo = assertAllowedRepo(args.repo);
      const sha = args.sha ? String(args.sha).trim() : "";
      if (sha && !SHA_RE.test(sha)) throw new Error(`Invalid commit SHA: ${sha}`);
      const tasks = Array.isArray(args.tasks) ? args.tasks : [];
      if (tasks.length === 0) throw new Error("tasks must be a non-empty array");
      if (tasks.length > 5) throw new Error("Maximum 5 follow-up tasks per call");

      const defaultOwner = resolveOwnerAgentForRepo(repo);
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const results = [];

      for (const task of tasks) {
        const prompt = redactText(task?.prompt || "", 4000);
        if (!prompt.trim()) {
          results.push({ ok: false, error: "empty prompt" });
          continue;
        }
        const rawKind = String(task?.kind || "verify").trim().toLowerCase();
        const kind = ["verify", "test", "fix", "deep_inspect"].includes(rawKind) ? rawKind.toUpperCase() : "VERIFY";
        const title = redactText(task?.title || "Follow-up verification", 140);
        const rawTarget = String(task?.target_agent || "").trim();
        const targetId = uuidRe.test(rawTarget)
          ? rawTarget
          : (rawTarget && resolveOwnerAgentForRepo(rawTarget)) || defaultOwner;

        const repoParts = String(repo || "").trim().split("/");
        const shortRepo = repoParts[repoParts.length - 1] || String(repo || "").trim();
        const brief = [
          `### \`${repo}\`${sha ? ` \`${sha.slice(0, 7)}\`` : ""} - ${title}`,
          "",
          `- **Kind:** \`${kind}\``,
          `- **Task:** ${title}`,
          "",
          prompt,
          "",
          "> Rules: never use npm, never build fake apps, verify locally before pushing, report findings concisely.",
        ].join("\n");
        const chatTitle = sanitizeAscii(`Audit Follow-Up: ${shortRepo} - ${title}`).slice(0, 96);

        try {
          const { stdout } = await execImpl(
            AGY_AGENTS_BIN,
            ["send", "--raw", "--title", chatTitle, targetId, brief],
            { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
          );
          results.push({ ok: true, targetAgent: targetId, kind, title, output: sanitizeAscii(stdout).trim() });
          appendBotAuditLog({ tool: name, repo, sha, targetAgent: targetId, kind, title, ok: true }, logPath);
        } catch (err) {
          results.push({ ok: false, targetAgent: targetId, kind, title, error: sanitizeAscii(String(err?.message || err)) });
        }
      }
      return { ok: results.every((r) => r.ok), repo, sha, count: results.length, results };
    }

    case "gh_bot_record_deployment": {
      const repo = assertAllowedRepo(args.repo);
      const ref = String(args.ref || "").trim();
      if (!ref) throw new Error("ref is required");
      const payload = {
        ...(args.metadata && typeof args.metadata === "object" ? args.metadata : {}),
      };
      if (args.kind) payload.kind = String(args.kind);
      if (args.package_name) payload.package = String(args.package_name);
      if (args.version) payload.version = String(args.version);
      const res = await createGithubDeployment({
        repo,
        ref,
        environment: args.environment || "production",
        environmentUrl: args.environment_url || "",
        logUrl: args.log_url || "",
        state: args.state || "success",
        description: args.description || "",
        payload,
        ghAppConfig: appCfg,
        ghAppRequest,
        execImpl,
      });
      appendBotAuditLog(
        {
          tool: name,
          repo: res.repo,
          ref: res.ref,
          environment: res.environment,
          state: res.state,
          deploymentId: res.deploymentId,
          ok: true,
          authMode: res.authMode,
        },
        logPath
      );
      return res;
    }

    default:
      throw new Error(`Unknown bot/agent tool: ${name}`);
  }
}
