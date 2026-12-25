import assert from "node:assert/strict";
import test from "node:test";
import {
  createGithubDeployment,
  extractDeployUrlFromOutput,
} from "../tools/gh-deployments.mjs";

test("extractDeployUrlFromOutput extracts live at and known deploy hosts", () => {
  assert.equal(
    extractDeployUrlFromOutput("deploy complete\nlive at: https://pm.eli.gift/packages/holywisp.\n"),
    "https://pm.eli.gift/packages/holywisp"
  );
  assert.equal(
    extractDeployUrlFromOutput("uploaded to https://abc123.pm-eli-gift.pages.dev/ successfully"),
    "https://abc123.pm-eli-gift.pages.dev/"
  );
  assert.equal(
    extractDeployUrlFromOutput("no urls here", "https://wisp.baby"),
    "https://wisp.baby"
  );
});

test("createGithubDeployment posts deployment and status via GitHub App with metadata and URL", async () => {
  const calls = [];
  const ghAppRequest = async (req) => {
    calls.push(req);
    if (req.endpoint.endsWith("/deployments")) {
      return { id: 987654 };
    }
    return { id: 123456 };
  };

  const res = await createGithubDeployment({
    repo: "Fracital/holyWisp",
    ref: "5fd22a6",
    environment: "pm.eli.gift",
    description: "x".repeat(200),
    payload: {
      kind: "pm-deploy",
      package: "holywisp",
      version: "1.2.3",
      api_token: "super-secret-value",
    },
    ghAppConfig: { configured: true },
    ghAppRequest,
  });

  assert.equal(res.ok, true);
  assert.equal(res.authMode, "github-app");
  assert.equal(res.deploymentId, 987654);
  assert.equal(res.statusId, 123456);
  assert.equal(res.environmentUrl, "https://pm.eli.gift/packages/holywisp");
  assert.equal(calls.length, 2);

  const dep = calls[0];
  assert.equal(dep.method, "POST");
  assert.equal(dep.endpoint, "/repos/Fracital/holyWisp/deployments");
  assert.deepEqual(dep.body.required_contexts, []);
  assert.equal(dep.body.auto_merge, false);
  assert.equal(dep.body.production_environment, true);
  assert.equal(dep.body.description.length, 140);
  assert.equal(dep.body.payload.source, "holywisp");
  assert.equal(dep.body.payload.kind, "pm-deploy");
  assert.equal(dep.body.payload.api_token, "[REDACTED]");

  const st = calls[1];
  assert.equal(st.method, "POST");
  assert.equal(st.endpoint, "/repos/Fracital/holyWisp/deployments/987654/statuses");
  assert.equal(st.body.state, "success");
  assert.equal(st.body.environment_url, "https://pm.eli.gift/packages/holywisp");
  assert.equal(st.body.auto_inactive, true);
});

test("createGithubDeployment rejects non-allowlisted repo owners", async () => {
  await assert.rejects(
    () =>
      createGithubDeployment({
        repo: "evil-org/repo",
        ref: "main",
        ghAppConfig: { configured: true },
        ghAppRequest: async () => ({ id: 1 }),
      }),
    /not allowlisted/
  );
});
