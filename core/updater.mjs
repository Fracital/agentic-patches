import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, saveConfig } from "./config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

function execFileAsync(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || err.message || `${cmd} failed`).trim()));
        return;
      }
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

export async function resolveTrackingRemoteAndBranch(repoDir, fallbackBranch) {
  try {
    const res = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], repoDir);
    const ref = res.stdout.trim();
    const slash = ref.indexOf("/");
    if (slash > 0 && slash < ref.length - 1) {
      return { remote: ref.slice(0, slash), branch: ref.slice(slash + 1) };
    }
  } catch {}
  return { remote: "origin", branch: fallbackBranch || "main" };
}

/** Check GitHub (or git tracking remote) for newer commits without mutating files. */
export async function checkForUpdates(opts = {}) {
  const cfg = loadConfig();
  const repoDir = opts.repoDir || REPO_ROOT;
  const fetchFn = opts.fetchImpl || globalThis.fetch;
  let branch = opts.branch || cfg.branch || "main";
  let remote = opts.remote || "origin";
  const repo = opts.repo || cfg.repo || "Fracital/agentic-patches";

  let localSha = null;
  let remoteSha = null;
  const isGit = fs.existsSync(path.join(repoDir, ".git"));
  if (isGit) {
    try {
      const res = await execFileAsync("git", ["rev-parse", "HEAD"], repoDir);
      localSha = res.stdout;
    } catch {}
    if (opts.useGitRemote) {
      try {
        const tracked = await resolveTrackingRemoteAndBranch(repoDir, branch);
        remote = opts.remote || tracked.remote;
        branch = opts.branch || tracked.branch;
        const ls = await execFileAsync("git", ["ls-remote", remote, `refs/heads/${branch}`], repoDir);
        const sha = ls.stdout.split(/\s+/)[0];
        if (sha && /^[0-9a-f]{40}$/i.test(sha)) remoteSha = sha;
      } catch {}
    }
  }

  // When useGitRemote is explicitly requested, NEVER fall back to GitHub API Fracital/agentic-patches@main
  // (which would falsely report updateAvailable=true on forks/branches).
  if (!opts.useGitRemote && !remoteSha && typeof fetchFn === "function") {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/commits/${branch}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "agentic-patches",
      },
    });
    if (res.ok) {
      const data = await res.json();
      remoteSha = data?.sha || null;
    }
  }

  const updateAvailable = Boolean(localSha && remoteSha && localSha !== remoteSha);
  return {
    repo,
    remote,
    branch,
    isGit,
    localSha,
    remoteSha,
    updateAvailable,
  };
}

/** Pull fast-forward updates from GitHub (or tracking remote) when running from a git clone. */
export async function updateFromGitHub(opts = {}) {
  const cfg = loadConfig();
  const repoDir = opts.repoDir || REPO_ROOT;
  const isGit = fs.existsSync(path.join(repoDir, ".git"));
  if (!isGit) {
    throw new Error(
      `Install directory ${repoDir} is not a git clone; re-run the installer script to update.`
    );
  }

  const toleratedSet = new Set(
    (Array.isArray(opts.toleratedDirtyFiles) ? opts.toleratedDirtyFiles : []).map((f) =>
      String(f || "").replace(/\\/g, "/").trim().toLowerCase()
    )
  );
  const toleratedDirty = [];
  if (opts.requireCleanTree) {
    const dirtyRaw = (await execFileAsync("git", ["status", "--porcelain", "--untracked-files=no"], repoDir)).stdout;
    if (dirtyRaw) {
      const blocked = [];
      for (const line of dirtyRaw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const filePath = trimmed.replace(/^[MADRCU?!]{1,2}\s+/, "").replace(/^"|"$/g, "").replace(/\\/g, "/");
        if (toleratedSet.has(filePath.toLowerCase())) {
          toleratedDirty.push(filePath);
        } else {
          blocked.push(filePath);
        }
      }
      if (blocked.length > 0) {
        throw new Error(`Refusing auto-pull on dirty working tree (${repoDir}): ${blocked.join(", ")}`);
      }
    }
  }

  const tracked = await resolveTrackingRemoteAndBranch(repoDir, cfg.branch || "main");
  const remote = opts.remote || tracked.remote || "origin";
  const branch = opts.branch || tracked.branch || cfg.branch || "main";

  const before = (await execFileAsync("git", ["rev-parse", "HEAD"], repoDir)).stdout;
  await execFileAsync("git", ["fetch", remote, branch], repoDir);
  await execFileAsync("git", ["pull", "--ff-only", remote, branch], repoDir);
  const after = (await execFileAsync("git", ["rev-parse", "HEAD"], repoDir)).stdout;
  saveConfig({ lastUpdatedAt: new Date().toISOString(), lastCommit: after });
  return {
    updated: before !== after,
    remote,
    branch,
    before,
    after,
    toleratedDirty,
  };
}
