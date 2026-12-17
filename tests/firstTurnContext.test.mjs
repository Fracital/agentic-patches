import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { executeBridgeTool } from "../patches/bridge/mcpBridge.mjs";

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("project_prompt grounds only the first turn and always delivers the user's prompt", async () => {
  const home = mkTmp("agy-fc-home-");
  const stateDir = mkTmp("agy-fc-state-");
  const project = mkTmp("agy-fc-proj-");
  const captured = [];

  const deps = {
    homeDir: home,
    stickyStateDir: stateDir,
    cosConfigFile: path.join(home, "no-cos-config.json"),
    goalApiKey: "test-key",
    sharedSettingsFn: () => ({
      goal: { baseUrl: "https://goal.test/v1", kind: "custom" },
      preferredModels: { goal: "test-model" },
    }),
    postJsonFn: async (_url, payload) => {
      captured.push(payload);
      return { model: "test-model", choices: [{ message: { content: "ok-response" } }] };
    },
  };

  const first = await executeBridgeTool(
    "project_prompt",
    { provider: "goal", project_dir: project, prompt: "hello world" },
    deps
  );
  assert.equal(first.ok, true);
  assert.equal(first.thread_reused, false);

  const firstContent = captured[0].messages.at(-1).content;
  assert.ok(firstContent.includes("agentic-bridge: first message"), "first turn must carry the grounding preamble");
  assert.ok(firstContent.includes(path.basename(project)), "preamble must name the project folder");
  assert.ok(firstContent.includes("hello world"), "user prompt must survive on the first turn");

  const second = await executeBridgeTool(
    "project_prompt",
    { provider: "goal", project_dir: project, prompt: "second turn" },
    deps
  );
  assert.equal(second.thread_reused, true);

  const secondContent = captured[1].messages.at(-1).content;
  assert.equal(secondContent, "second turn", "continuation delivers the user's prompt verbatim with no preamble");
  assert.ok(!secondContent.includes("agentic-bridge: first message"), "continuation must not repeat the preamble");

  const historyUser = captured[1].messages.find((m) => m.role === "user" && m.content === "hello world");
  assert.ok(historyUser, "stored history keeps the user's raw first prompt, not the preamble");

  for (const dir of [home, stateDir, project]) fs.rmSync(dir, { recursive: true, force: true });
});
