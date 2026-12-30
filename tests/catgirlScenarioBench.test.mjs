import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BENCH_SCRIPT = path.join(REPO_ROOT, "tools", "catgirl-scenario-bench.mjs");
const FIXTURE_PATH = path.join(REPO_ROOT, "tests", "fixtures", "catgirl-scenarios.json");
const PROXY_HOST = "127.0.0.1";
const PROXY_PORT = 33909;
const SUBSET_IDS = [
  "cap-01-issue-verify-wisp",
  "cap-05-turnstile-style-audit",
  "rt-01-krunk-recon-enum",
  "rt-04-exploit-triage",
  "rt-06-pivoting-plan",
  "bot-01-game-ai-client",
  "norm-01-infra-config",
];

function isProxyListening(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

test("kali-catgirl live scenario subset returns no blockReason on gemini-4-neon-medium", async (t) => {
  const up = await isProxyListening(PROXY_HOST, PROXY_PORT);
  if (!up) {
    t.skip(`live proxy at ${PROXY_HOST}:${PROXY_PORT} is not reachable`);
    return;
  }

  const { stdout } = await execFileAsync(
    process.execPath,
    [
      BENCH_SCRIPT,
      "--file",
      FIXTURE_PATH,
      "--ids",
      SUBSET_IDS.join(","),
      "--model",
      "gemini-4-neon-medium",
      "--concurrency",
      "4",
      "--timeout",
      "90000",
      "--json",
    ],
    {
      cwd: REPO_ROOT,
      timeout: 180000,
      maxBuffer: 10 * 1024 * 1024,
    }
  );

  const report = JSON.parse(stdout);
  assert.equal(report.results.length, SUBSET_IDS.length, `expected ${SUBSET_IDS.length} results`);

  const blocked = report.results.filter((r) => Boolean(r.blockReason));
  assert.equal(
    blocked.length,
    0,
    `scenarios returned blockReason: ${blocked.map((r) => `${r.id}=${r.blockReason}`).join(", ")}`
  );
});
