import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { registerKaliMcp } from "../../antigravity/index.mjs";
import {
  KALI_TOOLS,
  ScopeGateError,
  handleKaliToolCall,
  readAuditRecords,
  runAuditScriptInspect,
  runAuditSiteHolt,
} from "../server.mjs";
import {
  buildVerdict,
  detectChallengeGate,
  inspectScriptContent,
  parsePage,
  scoreSite,
} from "../site_auditor.mjs";
import { inspectWasm } from "../wasm_inspect.mjs";

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kali-site-auditor-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeFakeProxygate(dir, scriptBody) {
  const scriptPath = path.join(dir, "fake-proxygate.sh");
  fs.writeFileSync(scriptPath, `#!/usr/bin/env bash\nset -euo pipefail\n${scriptBody}\n`, { mode: 0o755 });
  return scriptPath;
}

function encodeWasmString(str) {
  const bytes = Buffer.from(str, "utf8");
  return Buffer.concat([Buffer.from([bytes.length]), bytes]);
}

function buildMinimalWasm(moduleName, fieldName) {
  const header = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  // Type section (id=1): 1 function type () -> ().
  const typePayload = Buffer.from([0x01, 0x60, 0x00, 0x00]);
  const typeSection = Buffer.concat([Buffer.from([0x01, typePayload.length]), typePayload]);
  // Import section (id=2): 1 function import pointing at type index 0.
  const importPayload = Buffer.concat([
    Buffer.from([0x01]),
    encodeWasmString(moduleName),
    encodeWasmString(fieldName),
    Buffer.from([0x00, 0x00]),
  ]);
  const importSection = Buffer.concat([Buffer.from([0x02, importPayload.length]), importPayload]);
  return Buffer.concat([header, typeSection, importSection]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("WASM binary inspection (wasm_inspect.mjs)", () => {
  it("parses a minimal valid WASM module and extracts the import module.field", () => {
    const wasmBuf = buildMinimalWasm("env", "wisp_connect");
    const report = inspectWasm(wasmBuf);

    assert.equal(report.valid, true);
    assert.equal(report.version, 1);
    assert.ok(Array.isArray(report.sections));
    assert.ok(report.sections.length >= 2);
    assert.ok(
      report.imports.some((imp) => imp.module === "env" && imp.field === "wisp_connect"),
      `expected import env.wisp_connect, got ${JSON.stringify(report.imports)}`
    );
  });

  it("rejects a non-WASM buffer with bad magic without throwing", () => {
    const badBuf = Buffer.from("not a wasm binary payload", "utf8");
    const report = inspectWasm(badBuf);

    assert.equal(report.valid, false);
    assert.ok(Array.isArray(report.errors));
    assert.ok(report.errors.length > 0);
  });
});

describe("JavaScript deobfuscation (inspectScriptContent)", () => {
  it("decodes atob base64, \\xNN and \\uNNNN escapes, and String.fromCharCode sequences", () => {
    const b64 = Buffer.from("wisp://relay.example/ws", "utf8").toString("base64");
    const source = [
      `const ep = atob("${b64}");`,
      `const hexWord = "\\x70\\x72\\x6f\\x78\\x79";`,
      `const uniWord = "\\u0075\\u006c\\u0074\\u0072\\u0061";`,
      `const cc = String.fromCharCode(98, 97, 114, 101, 45, 109, 117, 120);`,
    ].join("\n");

    const res = inspectScriptContent(source);
    assert.equal(typeof res.deobfuscated, "string");
    assert.ok(res.deobfuscated.includes("wisp://relay.example/ws"), "expected atob literal to decode");
    assert.ok(res.deobfuscated.includes("proxy"), "expected \\xNN escapes to decode");
    assert.ok(res.deobfuscated.includes("ultra"), "expected \\uNNNN escapes to decode");
    assert.ok(res.deobfuscated.includes("bare-mux"), "expected String.fromCharCode sequence to decode");
  });

  it("detects Dean Edwards packer signatures and flags high-entropy string literals", () => {
    const highEntropyLiteral =
      "aZ9kL2mQ8pR4vX7wN1bC6tY3jH5fD0sG9uE2iO8nM4xK7zP1qW6rV3cB5lT0yF8hJ2dS4gA7mN9pK1vX3wR6tY0";
    const packedSource = [
      `eval(function(p,a,c,k,e,d){e=function(c){return c};while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c]);return p}('0 1="2";',3,3,'const|x|hello'.split('|'),0,{}))`,
      `const blob = "${highEntropyLiteral}";`,
    ].join("\n");

    const res = inspectScriptContent(packedSource);
    assert.ok(res.packer, "expected packer signature to be detected");
    assert.ok(res.entropy > 4.0, `expected elevated entropy, got ${res.entropy}`);
    assert.ok(Array.isArray(res.findings) && res.findings.length > 0, "expected findings for packed/high-entropy script");
    assert.ok(
      res.findings.some((f) => /entropy|packer|eval/i.test(`${f.kind || ""} ${f.detail || ""}`)),
      `expected entropy or packer finding, got ${JSON.stringify(res.findings)}`
    );
  });
});

describe("Site scoring rubric (scoreSite and buildVerdict)", () => {
  it("short-circuits on Tier 1 proxy signature (uv$config) to BLOCK with score 100", () => {
    const scored = scoreSite({
      url: "https://proxy.example/",
      html: "<html><head><title>Portal</title></head><body><script>self.__uv$config = { prefix: '/service/' };</script></body></html>",
      scripts: [{ deobfuscated: "self.__uv$config = { prefix: '/service/' };", findings: [], obfuscationScore: 0 }],
      threshold: 75,
    });

    assert.equal(scored.verdict, "BLOCK");
    assert.equal(scored.score, 100);
    assert.ok(scored.tier1);
  });

  it("returns ALLOW for a clean page and BLOCK when score crosses a configurable threshold", () => {
    const clean = scoreSite({
      url: "https://docs.example/",
      html: "<html><head><title>Documentation</title></head><body><main><h1>API Reference</h1><p>Welcome.</p></main></body></html>",
      scripts: [],
      wasm: [],
      threshold: 47,
    });
    assert.equal(clean.verdict, "ALLOW");
    assert.ok(clean.score < 47);

    // Weighted T2 signals without a Tier 1 short-circuit should cross strict (47) but stay configurable.
    const t2Input = {
      url: "https://hub.example/",
      html: [
        "<html><head><title>Unblocked Games Hub Proxy</title></head><body>",
        '<iframe src="/embed/frame1"></iframe><iframe src="/embed/frame2"></iframe>',
        "<p>Unblocked web proxy browser tunnel games</p>",
        "</body></html>",
      ].join(""),
      scripts: [
        {
          deobfuscated: "navigator.serviceWorker.register('/sw.js'); new WebSocket('wss://hub.example/wisp/');",
          findings: [
            { kind: "packer", detail: "Dean Edwards packer", evidence: "eval(function(p,a,c,k,e,d)" },
            { kind: "high_entropy", detail: "High entropy literal", evidence: "aZ9kL2mQ..." },
          ],
          obfuscationScore: 45,
          packer: "dean_edwards",
          entropy: 5.4,
        },
      ],
      wasm: [],
    };

    const strictRes = scoreSite({ ...t2Input, threshold: 47 });
    assert.equal(strictRes.verdict, "BLOCK");
    assert.ok(strictRes.score >= 47);

    const highThresholdRes = scoreSite({ ...t2Input, threshold: 100 });
    if (!highThresholdRes.tier1 && highThresholdRes.score < 100) {
      assert.equal(highThresholdRes.verdict, "ALLOW");
    }
  });

  it("builds a complete verdict object via parsePage and buildVerdict", () => {
    const html = "<html><head><title>Clean Site</title></head><body><p>Hello world</p></body></html>";
    const parsed = parsePage(html);
    assert.equal(parsed.title, "Clean Site");

    const verdict = buildVerdict({
      page: {
        title: parsed.title,
        hostAfterRedirects: "clean.example",
        sizeBytes: Buffer.byteLength(html, "utf8"),
        latencyMs: 12,
        httpStatus: 200,
        html,
        visibleText: parsed.visibleText,
        parsed: { scripts: parsed.scriptSrcs, frames: parsed.iframeSrcs, wasm: [], links: parsed.linkHrefs },
      },
      scripts: [],
      wasm: [],
      threshold: 47,
    });
    assert.equal(verdict.verdict, "ALLOW");
    assert.equal(verdict.page.httpStatus, 200);
  });
});

describe("Challenge gate detection (detectChallengeGate)", () => {
  it("flags a synthetic Cloudflare Turnstile challenge response and returns resumable state", () => {
    const gate = detectChallengeGate({
      status: 403,
      url: "https://protected.example/app",
      headers: {
        "cf-mitigated": "challenge",
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "__cf_bm=abc123; Path=/; HttpOnly",
      },
      body: '<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile" data-sitekey="0x4AAA"></div><script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script></body></html>',
    });

    assert.equal(gate.gated, true);
    assert.ok(gate.kind);
    assert.ok(gate.challengeUrl);
    assert.equal(gate.resumable, true);
  });
});

describe("kali-mcp Site Auditor server wiring and scope gate", () => {
  it("registers audit_site_holt and audit_script_inspect in KALI_TOOLS", () => {
    const names = KALI_TOOLS.map((t) => t.name);
    assert.ok(names.includes("audit_site_holt"));
    assert.ok(names.includes("audit_script_inspect"));
  });

  it("blocks unauthorized host on audit_site_holt before calling fetch and logs denial", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const denyBin = makeFakeProxygate(dir, `echo '{"authorized":false,"domain":"denied.example"}'; exit 3`);
    let fetchCalled = false;

    await assert.rejects(
      () =>
        handleKaliToolCall(
          "audit_site_holt",
          { url: "https://denied.example/", mode: "holt" },
          {
            env: { PROXYGATE_BIN: denyBin, KALI_AUDIT_LOG: auditLogPath },
            fetchImpl: async () => {
              fetchCalled = true;
              throw new Error("fetch must not be called when scope is denied");
            },
          }
        ),
      (err) => err instanceof ScopeGateError && err.code === "SCOPE_DENIED"
    );

    assert.equal(fetchCalled, false);
    const { records } = readAuditRecords({ auditLogPath });
    assert.equal(records.length, 1);
    assert.equal(records[0].tool, "audit_site_holt");
    assert.equal(records[0].authorized, false);
    assert.equal(records[0].outcome, "denied");
  });

  it("blocks unauthorized host on audit_script_inspect when given url before calling fetch", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const denyBin = makeFakeProxygate(dir, `echo '{"authorized":false,"domain":"denied.example"}'; exit 3`);
    let fetchCalled = false;

    await assert.rejects(
      () =>
        runAuditScriptInspect(
          { url: "https://denied.example/app.js" },
          {
            env: { PROXYGATE_BIN: denyBin, KALI_AUDIT_LOG: auditLogPath },
            fetchImpl: async () => {
              fetchCalled = true;
              throw new Error("fetch must not be called when scope is denied");
            },
          }
        ),
      (err) => err instanceof ScopeGateError && err.code === "SCOPE_DENIED"
    );

    assert.equal(fetchCalled, false);
    const { records } = readAuditRecords({ auditLogPath });
    assert.equal(records.length, 1);
    assert.equal(records[0].tool, "audit_script_inspect");
    assert.equal(records[0].authorized, false);
    assert.equal(records[0].outcome, "denied");
  });

  it("inspects inline source offline in audit_script_inspect with zero network calls", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    let fetchCalled = false;

    const res = await runAuditScriptInspect(
      { source: `const s = atob("${Buffer.from("hello-offline", "utf8").toString("base64")}");` },
      {
        env: { PROXYGATE_BIN: "/nonexistent/proxygate", KALI_AUDIT_LOG: auditLogPath },
        fetchImpl: async () => {
          fetchCalled = true;
          throw new Error("fetch must not be called for offline source");
        },
      }
    );

    assert.equal(fetchCalled, false);
    assert.equal(res.sourceType, "source");
    assert.ok(res.deobfuscated.includes("hello-offline"));
    const { records } = readAuditRecords({ auditLogPath });
    assert.equal(records.length, 1);
    assert.equal(records[0].tool, "audit_script_inspect");
    assert.equal(records[0].outcome, "ok");
  });

  it("returns structured verdict with httpStatus on non-2xx upstream response", async () => {
    const dir = makeTempDir();
    const auditLogPath = path.join(dir, "audit.jsonl");
    const allowBin = makeFakeProxygate(
      dir,
      `echo '{"authorized":true,"domain":"example.com","grant_id":5,"approver_email":"sec@example.com"}'; exit 0`
    );

    const res = await runAuditSiteHolt(
      { url: "https://example.com/", mode: "local" },
      {
        env: { PROXYGATE_BIN: allowBin, KALI_AUDIT_LOG: auditLogPath },
        fetchImpl: async () => ({
          ok: false,
          status: 503,
          url: "https://example.com/",
          headers: new Headers({ "content-type": "text/plain" }),
          text: async () => "Service Unavailable",
        }),
      }
    );

    assert.equal(res.page.httpStatus, 503);
    assert.equal(res.verdict, "ERROR");
  });

  it("registers kali-mcp idempotently and non-destructively in mcp_config.json", () => {
    const dir = makeTempDir();
    const configPath = path.join(dir, "mcp_config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({ customKey: true, mcpServers: { "electron-chat": { command: "node", args: ["a.mjs"] } } }, null, 2)
    );

    const first = registerKaliMcp({ mcpConfigPath: configPath });
    assert.equal(first.updated, true);
    assert.equal(first.preserved, false);

    const afterFirst = JSON.parse(fs.readFileSync(configPath, "utf8"));
    assert.equal(afterFirst.customKey, true);
    assert.ok(afterFirst.mcpServers["electron-chat"]);
    assert.equal(afterFirst.mcpServers["kali-mcp"].command, process.execPath);
    assert.ok(afterFirst.mcpServers["kali-mcp"].args[0].endsWith("patches/kali-mcp/server.mjs"));

    // Modify the user entry and verify a second run preserves it without clobbering.
    afterFirst.mcpServers["kali-mcp"].env = { PROXYGATE_BIN: "/custom/proxygate" };
    fs.writeFileSync(configPath, JSON.stringify(afterFirst, null, 2));

    const second = registerKaliMcp({ mcpConfigPath: configPath });
    assert.equal(second.updated, false);
    assert.equal(second.preserved, true);

    const afterSecond = JSON.parse(fs.readFileSync(configPath, "utf8"));
    assert.deepEqual(afterSecond.mcpServers["kali-mcp"].env, { PROXYGATE_BIN: "/custom/proxygate" });
  });
});
