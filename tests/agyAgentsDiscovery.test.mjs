import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverLs } from "../patches/antigravity/agy-agents.mjs";

test("discoverLs locates live ls_*.json daemon files when env vars are unset", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-agents-test-"));
  const daemonDir = path.join(tmpHome, ".gemini", "antigravity", "daemon");
  fs.mkdirSync(daemonDir, { recursive: true });
  fs.writeFileSync(
    path.join(daemonDir, "ls_deadbeef.json"),
    JSON.stringify({ pid: process.pid, httpPort: 45123, csrfToken: "tok-123" })
  );

  const prevEnv = {
    HOME: process.env.HOME,
    ANTIGRAVITY_LS_ADDRESS: process.env.ANTIGRAVITY_LS_ADDRESS,
    ANTIGRAVITY_CSRF_TOKEN: process.env.ANTIGRAVITY_CSRF_TOKEN,
    ANTIGRAVITY_APP_DATA_DIR: process.env.ANTIGRAVITY_APP_DATA_DIR,
  };
  try {
    process.env.HOME = tmpHome;
    delete process.env.ANTIGRAVITY_LS_ADDRESS;
    delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    delete process.env.ANTIGRAVITY_APP_DATA_DIR;
    const found = discoverLs();
    assert.equal(found.addr, "localhost:45123");
    assert.equal(found.token, "tok-123");
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
