#!/usr/bin/env node
/**
 * kali-mcp: authorized security-assessment MCP server (JSON-RPC 2.0 over stdio).
 * Enforces proxygate scope authorization before any remote network tool runs
 * and records every tool invocation to an append-only JSONL audit log.
 */
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { appendAuditRecord, getDefaultAuditLogPath, readAuditRecords } from "./audit.mjs";
import {
  buildSecurityTrailsUrl,
  runReconCrtsh,
  runReconDns,
  runReconHttpTls,
  runReconPortBanner,
  runReconRdap,
  runSecurityTrailsQuery,
} from "./recon.mjs";
import { buildMarkdownReport, buildSarifReport, exportAuditReport } from "./report.mjs";
import {
  AUTHORIZATION_REQUIREMENTS_SUMMARY,
  ScopeGateError,
  authorizeScope,
  checkScope,
  enforceScope,
  getScopeStatus,
  isScopeGateDisabled,
  normalizeTargetHost,
} from "./scope.mjs";

export {
  AUTHORIZATION_REQUIREMENTS_SUMMARY,
  ScopeGateError,
  appendAuditRecord,
  authorizeScope,
  buildMarkdownReport,
  buildSarifReport,
  buildSecurityTrailsUrl,
  checkScope,
  enforceScope,
  exportAuditReport,
  getDefaultAuditLogPath,
  getScopeStatus,
  isScopeGateDisabled,
  normalizeTargetHost,
  readAuditRecords,
  runReconCrtsh,
  runReconDns,
  runReconHttpTls,
  runReconPortBanner,
  runReconRdap,
  runSecurityTrailsQuery,
};

const SERVER_INFO = {
  name: "kali-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";

export const KALI_TOOLS = [
  {
    name: "scope_status",
    description:
      "Inspect currently active authorization grants from the proxygate cache and local grant store, and optionally check a specific domain.",
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description: "Optional domain or host to check via proxygate check --domain <host> --json.",
        },
        refresh: {
          type: "boolean",
          description: "When true, run proxygate cache before reading cached grants.",
        },
        cache_path: {
          type: "string",
          description: "Optional override path to proxygate grants.json cache file.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "scope_check",
    description:
      "Check whether a target domain or IP is authorized by running proxygate check --domain <host> --json (exit 0 authorized, exit 3 denied, exit 4 fail closed).",
    inputSchema: {
      type: "object",
      required: ["domain"],
      properties: {
        domain: {
          type: "string",
          description: "Target domain or IP address to check.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "scope_authorize",
    description:
      "Interactive authorization disclaimer and consent confirmation tool. Validates written authorization metadata (asset owner sign-off, approver name and email, authorized domains/IPs, permitted techniques, time window, rules of engagement) before recording a grant via estrohelp /api/account/authorizations or the local offline grant store.",
    inputSchema: {
      type: "object",
      required: ["confirmation", "approver_name", "approver_email", "domains", "window_end"],
      properties: {
        confirmation: {
          type: "string",
          enum: ["yes", "no", "other"],
          description:
            'Explicit confirmation that written authorization is held: "yes" to proceed, "no" to decline, or "other" with confirmation_explanation.',
        },
        consent: {
          type: "string",
          enum: ["yes", "no", "other"],
          description: 'Alias for confirmation ("yes", "no", or "other").',
        },
        confirmation_explanation: {
          type: "string",
          description: 'Custom explanation when confirmation is "other".',
        },
        approver_name: {
          type: "string",
          description: "Full name of the asset owner or authorized approver.",
        },
        approver_email: {
          type: "string",
          description: "Email contact of the approver.",
        },
        authorization_ref: {
          type: "string",
          description: "Reference ID (ticket, SOW, or signed authorization letter ID). Reusing an active ref expands its domain scope.",
        },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Non-empty list of authorized target domains or IP addresses.",
        },
        window_start: {
          type: "string",
          description: "ISO-8601 UTC start timestamp of the authorization window (defaults to now).",
        },
        window_end: {
          type: "string",
          description: "ISO-8601 UTC end timestamp of the authorization window (must be in the future).",
        },
        techniques_allowed: {
          oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
          description: "Permitted assessment techniques (for example passive_recon, tls_audit, port_banner).",
        },
        rules_of_engagement: {
          type: "string",
          description: "Rules of engagement summary (rate limits, exclusions, escalation path).",
        },
        offline: {
          type: "boolean",
          description: "Force recording to the local offline grant store even when ESTROHELP_API_BASE is set.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "recon_dns",
    description:
      "Authorized DNS lookup (A, AAAA, MX, TXT, NS, CNAME) plus reverse PTR lookup via node:dns/promises. Enforces scope gate first.",
    inputSchema: {
      type: "object",
      required: ["domain"],
      properties: {
        domain: { type: "string", description: "Authorized target domain." },
        record_types: {
          type: "array",
          items: { type: "string", enum: ["A", "AAAA", "MX", "TXT", "NS", "CNAME"] },
          description: "Record types to query. Defaults to all six.",
        },
        include_ptr: {
          type: "boolean",
          description: "Perform reverse PTR lookups for discovered A/AAAA addresses (default true).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "recon_rdap",
    description:
      "Authorized RDAP domain or IP registration lookup via https://rdap.org/. Enforces scope gate first and honors proxy env vars.",
    inputSchema: {
      type: "object",
      required: ["target"],
      properties: {
        target: { type: "string", description: "Authorized target domain or IP address." },
        type: {
          type: "string",
          enum: ["domain", "ip"],
          description: "Optional explicit RDAP lookup type (auto-detected if omitted).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "recon_crtsh",
    description:
      "Authorized Certificate Transparency subdomain discovery via crt.sh (deduplicated). Enforces scope gate first and honors proxy env vars.",
    inputSchema: {
      type: "object",
      required: ["domain"],
      properties: {
        domain: { type: "string", description: "Authorized base domain." },
        limit: { type: "integer", minimum: 1, maximum: 5000, description: "Maximum subdomains to return (default 500)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "recon_http_tls",
    description:
      "Authorized HTTP header, redirect chain, and TLS certificate metadata inspection (subject, issuer, SANs, validity, protocol, cipher). Enforces scope gate first.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full http:// or https:// URL to inspect." },
        host: { type: "string", description: "Target host (used when url is omitted)." },
        port: { type: "integer", minimum: 1, maximum: 65535, description: "Target port (default 443)." },
        path: { type: "string", description: "URL path (default /)." },
        max_redirects: { type: "integer", minimum: 0, maximum: 10, description: "Max redirects to follow (default 5)." },
        timeout_ms: { type: "integer", minimum: 500, maximum: 30000, description: "Timeout in ms (default 10000)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "recon_port_banner",
    description:
      "Authorized bounded TCP connect and optional banner grab over an explicit host and port list (max 64 ports per call). Enforces scope gate first.",
    inputSchema: {
      type: "object",
      required: ["host", "ports"],
      properties: {
        host: { type: "string", description: "Authorized target hostname or IP." },
        ports: {
          type: "array",
          items: { type: "integer", minimum: 1, maximum: 65535 },
          minItems: 1,
          maxItems: 64,
          description: "Explicit TCP port numbers to probe (max 64).",
        },
        timeout_ms: { type: "integer", minimum: 200, maximum: 15000, description: "Per-port timeout in ms (default 2000)." },
        grab_banner: { type: "boolean", description: "Attempt to read initial server banner (default true)." },
        max_banner_bytes: { type: "integer", minimum: 32, maximum: 4096, description: "Max banner bytes to capture (default 512)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "securitytrails_query",
    description:
      "Authorized SecurityTrails v1 API query (domain_info, subdomains, dns_history, associated_domains) using SECURITYTRAILS_API_KEY. Enforces scope gate first.",
    inputSchema: {
      type: "object",
      required: ["domain", "query_type"],
      properties: {
        domain: { type: "string", description: "Authorized target domain." },
        query_type: {
          type: "string",
          enum: ["domain_info", "subdomains", "dns_history", "associated_domains"],
          description: "SecurityTrails endpoint type.",
        },
        record_type: {
          type: "string",
          enum: ["a", "aaaa", "mx", "ns", "soa", "txt"],
          description: "DNS record type for dns_history (default a).",
        },
        page: { type: "integer", minimum: 1, description: "Result page number (default 1)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "report_export",
    description:
      "Export recorded session findings from the JSONL audit log (KALI_AUDIT_LOG) into Markdown and SARIF 2.1.0 JSON.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["both", "markdown", "sarif"],
          description: 'Export format (default "both").',
        },
        audit_log_path: {
          type: "string",
          description: "Optional override path to audit.jsonl.",
        },
        output_dir: {
          type: "string",
          description: "Optional directory to write report.md and/or report.sarif.json (mode 0600).",
        },
        target_filter: {
          type: "string",
          description: "Optional substring filter on target host.",
        },
        engagement_title: {
          type: "string",
          description: "Optional report heading.",
        },
      },
      additionalProperties: false,
    },
  },
];

export async function handleKaliToolCall(name, args = {}, options = {}) {
  switch (name) {
    case "scope_status": {
      const result = await getScopeStatus(args, options);
      appendAuditRecord(
        {
          tool: "scope_status",
          target: args.domain ? normalizeTargetHost(args.domain) || String(args.domain) : "all",
          authorized: result.domain_check ? Boolean(result.domain_check.authorized) : true,
          grant_id: result.domain_check?.grant_id ?? null,
          approver_email: result.domain_check?.approver_email ?? null,
          outcome: "ok",
          summary: `Active grants: ${result.active_grants.length}, authorized domains: ${result.authorized_domains.length}`,
        },
        options
      );
      return result;
    }

    case "scope_check": {
      const domain = String(args.domain || "").trim();
      if (!domain) throw new Error("domain is required.");
      const result = await checkScope(domain, options);
      appendAuditRecord(
        {
          tool: "scope_check",
          target: result.domain || domain,
          authorized: Boolean(result.authorized),
          grant_id: result.grant_id ?? null,
          approver_email: result.approver_email ?? null,
          outcome: result.authorized ? "ok" : result.exit_code === 3 ? "denied" : "gate_error",
          summary: result.authorized
            ? `Authorized (${result.mode})`
            : result.error || `Not authorized (exit ${result.exit_code})`,
        },
        options
      );
      return result;
    }

    case "scope_authorize": {
      const result = await authorizeScope(args, options);
      const targetStr = Array.isArray(result.domains)
        ? result.domains.join(",")
        : Array.isArray(args.domains)
          ? args.domains.join(",")
          : "";
      appendAuditRecord(
        {
          tool: "scope_authorize",
          target: targetStr,
          authorized: Boolean(result.accepted),
          grant_id: result.grant_id ?? null,
          approver_email: result.approver_email ?? (args.approver_email || null),
          outcome: result.accepted ? "ok" : "rejected",
          summary: result.accepted
            ? `Recorded grant (${result.storage}) for ${result.domains.length} domain(s)`
            : result.reason || "Authorization rejected",
        },
        options
      );
      return result;
    }

    case "recon_dns":
      return runReconDns(args, options);

    case "recon_rdap":
      return runReconRdap(args, options);

    case "recon_crtsh":
      return runReconCrtsh(args, options);

    case "recon_http_tls":
      return runReconHttpTls(args, options);

    case "recon_port_banner":
      return runReconPortBanner(args, options);

    case "securitytrails_query":
      return runSecurityTrailsQuery(args, options);

    case "report_export": {
      const result = exportAuditReport(args, options);
      appendAuditRecord(
        {
          tool: "report_export",
          target: args.target_filter || "all",
          authorized: true,
          grant_id: null,
          approver_email: null,
          outcome: "ok",
          summary: `Exported ${result.record_count} audit record(s) in format=${result.format}`,
        },
        options
      );
      return result;
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleRpcMessage(req, state = {}) {
  const id = req?.id;
  const isNotification = id === undefined || id === null;

  if (req?.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }
  if (req?.method === "notifications/initialized" || isNotification) {
    return null;
  }
  if (req?.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (req?.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: KALI_TOOLS } };
  }
  if (req?.method === "tools/call") {
    const toolName = req.params?.name;
    const toolArgs = req.params?.arguments || {};
    try {
      const data = await handleKaliToolCall(toolName, toolArgs, state.options || {});
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: String(err?.message || err) }],
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req?.method}` },
  };
}

function sendJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

export function startMcpStdioServer(options = {}) {
  const env = options.env || process.env;
  if (isScopeGateDisabled(env)) {
    process.stderr.write(
      "[kali-mcp] WARNING: KALI_SCOPE_GATE=off is set. Scope authorization gate is DISABLED (local lab mode only).\n"
    );
  }
  const state = { options };
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }
    const id = req?.id;
    const isNotification = id === undefined || id === null;
    try {
      const response = await handleRpcMessage(req, state);
      if (response) sendJsonRpc(response);
    } catch (err) {
      if (!isNotification) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: String(err?.message || err) },
        });
      }
    }
  });
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  startMcpStdioServer();
}
