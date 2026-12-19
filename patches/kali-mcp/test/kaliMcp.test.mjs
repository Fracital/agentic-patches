import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  ScopeGateError,
  appendAuditRecord,
  authorizeScope,
  checkScope,
  enforceScope,
  exportAuditReport,
  handleKaliToolCall,
  handleRpcMessage,
  readAuditRecords,
  runSecurityTrailsQuery,
} from "../server.mjs";

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kali-mcp-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeFakeProxygate(dir, scriptBody) {
  const scriptPath = path.join(dir, "fake-proxygate.sh");
  fs.writeFileSync(scriptPath, `#!/usr/bin/env bash\nset -euo pipefail\n${scriptBody}\n`, { mode: 0o755 });
  return scriptPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("proxygate scope gate enforcement", () => {
  it("allows target when proxygate exits 0 with grant metadata", async () => {
    const dir = makeTempDir();
    const bin = makeFakeProxygate(
      dir,
      `
cat <<'EOF'
{"authorized":true,"domain":"example.com","grant_id":42,"target_domain":"example.com","approver_name":"Jane Owner","approver_email":"jane@example.com","authorization_ref":"SOW-100","from_cache":true}
EOF
exit 0
`
    );

    const res = await enforceScope("https://Example.COM:443/path", {
      env: { PROXYGATE_BIN: bin },
    });
    assert.equal(res.authorized, true);
    assert.equal(res.domain, "example.com");
    assert.equal(res.grant_id, 42);
    assert.equal(res.approver_email, "jane@example.com");
    assert.equal(res.from_cache, true);
  });

  it("denies target when proxygate exits 3", async () => {
    const dir = makeTempDir();
    const bin = makeFakeProxygate(
      dir,
      `
echo '{"authorized":false,"domain":"blocked.example"}'
exit 3
`
    );

    const check = await checkScope("blocked.example", { env: { PROXYGATE_BIN: bin } });
    assert.equal(check.authorized, false);
    assert.equal(check.exit_code, 3);

    await assert.rejects(
      () => enforceScope("blocked.example", { env: { PROXYGATE_BIN: bin } }),
      (err) => {
        assert.ok(err instanceof ScopeGateError);
        assert.equal(err.code, "SCOPE_DENIED");
        assert.equal(err.exitCode, 3);
        return true;
      }
    );
  });

  it("fails closed when proxygate exits 4", async () => {
    const dir = makeTempDir();
    const bin = makeFakeProxygate(
      dir,
      `
echo "missing API token" >&2
exit 4
`
    );

    await assert.rejects(
      () => enforceScope("example.com", { env: { PROXYGATE_BIN: bin } }),
      (err) => {
        assert.ok(err instanceof ScopeGateError);
        assert.equal(err.code, "GATE_ERROR");
        assert.equal(err.exitCode, 4);
        assert.match(err.message, /failed closed/i);
        return true;
      }
    );
  });

  it("fails closed on spawn error when proxygate binary does not exist", async () => {
    await assert.rejects(
      () => enforceScope("example.com", { env: { PROXYGATE_BIN: "/nonexistent/proxygate-missing-bin" } }),
      (err) => {
        assert.ok(err instanceof ScopeGateError);
        assert.equal(err.code, "GATE_ERROR");
        assert.match(err.message, /failed closed/i);
        return true;
      }
    );
  });

  it("allows local lab bypass when KALI_SCOPE_GATE=off", async () => {
    const res = await enforceScope("lab.internal", {
      env: { KALI_SCOPE_GATE: "off", PROXYGATE_BIN: "/nonexistent/proxygate" },
    });
    assert.equal(res.authorized, true);
    assert.equal(res.mode, "lab_bypass");
    assert.match(res.warning, /KALI_SCOPE_GATE=off/);
  });
});

describe("scope_authorize validation and grant persistence", () => {
  const futureEnd = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  it("rejects missing approver_email", async () => {
    const dir = makeTempDir();
    const res = await authorizeScope(
      {
        confirmation: "yes",
        approver_name: "Alice Admin",
        domains: ["example.com"],
        window_end: futureEnd,
      },
      { env: { KALI_LOCAL_GRANTS_FILE: path.join(dir, "grants.json") } }
    );
    assert.equal(res.accepted, false);
    assert.ok(res.errors.some((e) => /approver_email/i.test(e)));
  });

  it('rejects consent: "no"', async () => {
    const dir = makeTempDir();
    const res = await authorizeScope(
      {
        consent: "no",
        approver_name: "Alice Admin",
        approver_email: "alice@example.com",
        domains: ["example.com"],
        window_end: futureEnd,
      },
      { env: { KALI_LOCAL_GRANTS_FILE: path.join(dir, "grants.json") } }
    );
    assert.equal(res.accepted, false);
    assert.equal(res.confirmation, "no");
    assert.match(res.reason, /declined/i);
  });

  it('rejects confirmation: "other" and preserves custom explanation', async () => {
    const dir = makeTempDir();
    const res = await authorizeScope(
      {
        confirmation: "other",
        confirmation_explanation: "Pending legal review",
        approver_name: "Alice Admin",
        approver_email: "alice@example.com",
        domains: ["example.com"],
        window_end: futureEnd,
      },
      { env: { KALI_LOCAL_GRANTS_FILE: path.join(dir, "grants.json") } }
    );
    assert.equal(res.accepted, false);
    assert.equal(res.confirmation, "other");
    assert.equal(res.confirmation_explanation, "Pending legal review");
  });

  it("accepts valid consent and expands domain list for an existing authorization_ref", async () => {
    const dir = makeTempDir();
    const grantsFile = path.join(dir, "local-grants.json");
    const env = { KALI_LOCAL_GRANTS_FILE: grantsFile };

    const first = await authorizeScope(
      {
        consent: "yes",
        approver_name: "Alice Admin",
        approver_email: "alice@example.com",
        authorization_ref: "AUTH-2026-01",
        domains: ["example.com", "api.example.com"],
        window_end: futureEnd,
        techniques_allowed: ["passive_recon", "tls_audit"],
        rules_of_engagement: "Passive and low-rate checks only.",
      },
      { env }
    );
    assert.equal(first.accepted, true);
    assert.equal(first.storage, "local_store");
    assert.deepEqual(first.domains, ["example.com", "api.example.com"]);

    // Expand scope under the same authorization_ref
    const second = await authorizeScope(
      {
        confirmation: "yes",
        approver_name: "Alice Admin",
        approver_email: "alice@example.com",
        authorization_ref: "AUTH-2026-01",
        domains: ["staging.example.com", "example.com"],
        window_end: futureEnd,
      },
      { env }
    );
    assert.equal(second.accepted, true);
    assert.equal(second.grant_id, first.grant_id);
    assert.deepEqual(second.domains, ["api.example.com", "example.com", "staging.example.com"]);

    const stored = JSON.parse(fs.readFileSync(grantsFile, "utf8"));
    assert.equal(stored.grants.length, 1);
    assert.deepEqual(stored.grants[0].domains, ["api.example.com", "example.com", "staging.example.com"]);
  });

  it("posts grants to estrohelp API when ESTROHELP_API_BASE and ESTROHELP_API_KEY are set", async () => {
    const calls = [];
    const stubFetch = async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 99, status: "active" }),
      };
    };

    const res = await authorizeScope(
      {
        confirmation: "yes",
        approver_name: "Alice Admin",
        approver_email: "alice@example.com",
        authorization_ref: "AUTH-REMOTE-1",
        domains: ["example.com"],
        window_end: futureEnd,
      },
      {
        env: {
          ESTROHELP_API_BASE: "https://estrohelp.internal",
          ESTROHELP_API_KEY: "secret-token-123",
        },
        fetchImpl: stubFetch,
      }
    );

    assert.equal(res.accepted, true);
    assert.equal(res.storage, "estrohelp_api");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://estrohelp.internal/api/account/authorizations");
    assert.equal(calls[0].init.headers.Authorization, "Bearer secret-token-123");
  });
});

describe("audit trail writer and Markdown + SARIF 2.1.0 report exporter", () => {
  it("appends JSONL records with mode 0600 and exports valid Markdown and SARIF 2.1.0", () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const outDir = path.join(dir, "reports");

    appendAuditRecord(
      {
        timestamp: "2026-12-19T21:00:00.000Z",
        tool: "recon_dns",
        target: "example.com",
        authorized: true,
        grant_id: 42,
        approver_email: "owner@example.com",
        outcome: "ok",
        summary: "Resolved A(1), MX(2)",
      },
      { auditLogPath }
    );
    appendAuditRecord(
      {
        timestamp: "2026-12-19T21:01:00.000Z",
        tool: "recon_rdap",
        target: "outofscope.example",
        authorized: false,
        grant_id: null,
        approver_email: null,
        outcome: "denied",
        summary: 'Scope denied (exit 3): no active authorization grant covers "outofscope.example".',
      },
      { auditLogPath }
    );

    const mode = fs.statSync(auditLogPath).mode & 0o777;
    assert.equal(mode, 0o600);

    const readBack = readAuditRecords({ auditLogPath });
    assert.equal(readBack.records.length, 2);
    assert.equal(readBack.parseErrors, 0);

    const exported = exportAuditReport(
      {
        format: "both",
        audit_log_path: auditLogPath,
        output_dir: outDir,
        engagement_title: "Q4 Assessment",
      },
      { generatedAt: "2026-12-19T21:05:00.000Z" }
    );

    assert.equal(exported.record_count, 2);
    assert.equal(exported.files_written.length, 2);
    assert.match(exported.markdown, /# Q4 Assessment/);
    assert.match(exported.markdown, /example\.com/);
    assert.match(exported.markdown, /owner@example\.com/);
    assert.match(exported.markdown, /outofscope\.example/);

    assert.equal(exported.sarif.version, "2.1.0");
    assert.equal(exported.sarif.$schema, "https://json.schemastore.org/sarif-2.1.0.json");
    assert.equal(exported.sarif.runs.length, 1);
    assert.equal(exported.sarif.runs[0].tool.driver.name, "kali-mcp");
    assert.equal(exported.sarif.runs[0].results.length, 2);
    assert.equal(exported.sarif.runs[0].results[0].level, "note");
    assert.equal(exported.sarif.runs[0].results[1].level, "error");
    assert.equal(exported.sarif.runs[0].results[1].ruleId, "kali-mcp/scope-gate/denied");

    assert.ok(fs.existsSync(path.join(outDir, "report.md")));
    assert.ok(fs.existsSync(path.join(outDir, "report.sarif.json")));
  });
});

describe("securitytrails_query request shaping and scope-gate enforcement", () => {
  it("blocks unauthorized domain before calling fetch and logs denial", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const denyBin = makeFakeProxygate(dir, `echo '{"authorized":false}'; exit 3`);
    let fetchCalled = false;

    await assert.rejects(
      () =>
        runSecurityTrailsQuery(
          { domain: "unauthorized.example", query_type: "domain_info" },
          {
            env: {
              PROXYGATE_BIN: denyBin,
              SECURITYTRAILS_API_KEY: "st-key-xyz",
              KALI_AUDIT_LOG: auditLogPath,
            },
            fetchImpl: async () => {
              fetchCalled = true;
              throw new Error("fetch must not be called");
            },
          }
        ),
      (err) => err instanceof ScopeGateError && err.code === "SCOPE_DENIED"
    );

    assert.equal(fetchCalled, false);
    const { records } = readAuditRecords({ auditLogPath });
    assert.equal(records.length, 1);
    assert.equal(records[0].tool, "securitytrails_query");
    assert.equal(records[0].authorized, false);
    assert.equal(records[0].outcome, "denied");
  });

  it("shapes requests for all four query types with APIKEY header", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const allowBin = makeFakeProxygate(
      dir,
      `echo '{"authorized":true,"domain":"example.com","grant_id":7,"approver_email":"sec@example.com"}'; exit 0`
    );

    const seenRequests = [];
    const stubFetch = async (url, init) => {
      seenRequests.push({ url, headers: init.headers });
      return {
        ok: true,
        status: 200,
        json: async () => ({ mocked: true, url }),
      };
    };

    const opts = {
      env: {
        PROXYGATE_BIN: allowBin,
        SECURITYTRAILS_API_KEY: "st-secret-key",
        KALI_AUDIT_LOG: auditLogPath,
      },
      fetchImpl: stubFetch,
    };

    await runSecurityTrailsQuery({ domain: "example.com", query_type: "domain_info" }, opts);
    await runSecurityTrailsQuery({ domain: "example.com", query_type: "subdomains" }, opts);
    await runSecurityTrailsQuery({ domain: "example.com", query_type: "dns_history", record_type: "mx", page: 2 }, opts);
    await runSecurityTrailsQuery({ domain: "example.com", query_type: "associated_domains", page: 3 }, opts);

    assert.deepEqual(
      seenRequests.map((r) => r.url),
      [
        "https://api.securitytrails.com/v1/domain/example.com",
        "https://api.securitytrails.com/v1/domain/example.com/subdomains?children_only=false",
        "https://api.securitytrails.com/v1/history/example.com/dns/mx?page=2",
        "https://api.securitytrails.com/v1/domain/example.com/associated?page=3",
      ]
    );
    for (const r of seenRequests) {
      assert.equal(r.headers.APIKEY, "st-secret-key");
    }

    const { records } = readAuditRecords({ auditLogPath });
    assert.equal(records.length, 4);
    assert.ok(records.every((r) => r.authorized === true && r.grant_id === 7 && r.outcome === "ok"));
  });
});

describe("MCP JSON-RPC 2.0 handler", () => {
  it("handles initialize, tools/list, and tools/call", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const allowBin = makeFakeProxygate(
      dir,
      `echo '{"authorized":true,"domain":"example.com","grant_id":12,"approver_email":"sec@example.com"}'; exit 0`
    );

    const initResp = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.equal(initResp.result.serverInfo.name, "kali-mcp");

    const listResp = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const toolNames = listResp.result.tools.map((t) => t.name);
    for (const required of [
      "scope_status",
      "scope_check",
      "scope_authorize",
      "recon_dns",
      "recon_rdap",
      "recon_crtsh",
      "recon_http_tls",
      "recon_port_banner",
      "securitytrails_query",
      "report_export",
    ]) {
      assert.ok(toolNames.includes(required), `missing tool ${required}`);
    }

    const callResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "scope_check", arguments: { domain: "example.com" } },
      },
      { options: { env: { PROXYGATE_BIN: allowBin, KALI_AUDIT_LOG: auditLogPath } } }
    );
    assert.equal(callResp.result.isError, undefined);
    const payload = JSON.parse(callResp.result.content[0].text);
    assert.equal(payload.authorized, true);
    assert.equal(payload.grant_id, 12);

    // Also verify recon_port_banner rejects > 64 ports
    await assert.rejects(
      () =>
        handleKaliToolCall(
          "recon_port_banner",
          {
            host: "example.com",
            ports: Array.from({ length: 65 }, (_, i) => i + 1),
          },
          { env: { PROXYGATE_BIN: allowBin, KALI_AUDIT_LOG: auditLogPath } }
        ),
      /Maximum is 64 ports/
    );
  });
});
