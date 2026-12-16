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

/** Check GitHub for newer commits on the configured repo/branch without mutating files. */
export async function checkForUpdates(opts = {}) {
  const cfg = loadConfig();
  const repoDir = opts.repoDir || REPO_ROOT;
  const fetchFn = opts.fetchImpl || globalThis.fetch;
  const branch = cfg.branch || "main";
  const repo = cfg.repo || "Fracital/agentic-patches";

  let localSha = null;
  const isGit = fs.existsSync(path.join(repoDir, ".git"));
  if (isGit) {
    try {
      const res = await execFileAsync("git", ["rev-parse", "HEAD"], repoDir);
      localSha = res.stdout;
    } catch {}
  }

  let remoteSha = null;
  if (typeof fetchFn === "function") {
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
    branch,
    isGit,
    localSha,
    remoteSha,
    updateAvailable,
  };
}

/** Pull fast-forward updates from GitHub when running from a git clone. */
export async function updateFromGitHub(opts = {}) {
  const cfg = loadConfig();
  const repoDir = opts.repoDir || REPO_ROOT;
  const branch = cfg.branch || "main";
  const isGit = fs.existsSync(path.join(repoDir, ".git"));
  if (!isGit) {
    throw new Error(
      `Install directory ${repoDir} is not a git clone; re-run the installer script to update.`
    );
  }

  const before = (await execFileAsync("git", ["rev-parse", "HEAD"], repoDir)).stdout;
  await execFileAsync("git", ["fetch", "origin", branch], repoDir);
  await execFileAsync("git", ["pull", "--ff-only", "origin", branch], repoDir);
  const after = (await execFileAsync("git", ["rev-parse", "HEAD"], repoDir)).stdout;
  saveConfig({ lastUpdatedAt: new Date().toISOString(), lastCommit: after });
  return {
    updated: before !== after,
    before,
    after,
  };
}
