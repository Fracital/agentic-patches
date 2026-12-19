import fs from "node:fs";
import path from "node:path";
import { readAuditRecords } from "./audit.mjs";

const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";

function escapeMdCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function outcomeToSarifLevel(record) {
  const outcome = String(record.outcome || "").toLowerCase();
  if (outcome === "denied" || outcome === "gate_error" || outcome === "error") {
    return "error";
  }
  if (outcome === "warning" || outcome === "partial") {
    return "warning";
  }
  return "note";
}

function ruleIdForRecord(record) {
  const tool = String(record.tool || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
  const outcome = String(record.outcome || "ok").toLowerCase();
  if (outcome === "denied" || outcome === "gate_error") {
    return `kali-mcp/scope-gate/${outcome}`;
  }
  return `kali-mcp/${tool}`;
}

export function buildMarkdownReport(records, options = {}) {
  const title = options.engagementTitle || "Authorized Security Assessment Report";
  const generatedAt = options.generatedAt || new Date().toISOString();

  const total = records.length;
  const authorizedCount = records.filter((r) => r.authorized).length;
  const deniedCount = records.filter((r) => String(r.outcome) === "denied" || String(r.outcome) === "gate_error").length;
  const errorCount = records.filter((r) => String(r.outcome) === "error").length;
  const targets = [...new Set(records.map((r) => r.target).filter(Boolean))].sort();
  const approvers = [...new Set(records.map((r) => r.approver_email).filter(Boolean))].sort();

  const lines = [
    `# ${title}`,
    "",
    `Generated: ${generatedAt}`,
    "",
    "## Summary",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Total recorded actions | ${total} |`,
    `| Authorized actions | ${authorizedCount} |`,
    `| Denied or gate-blocked actions | ${deniedCount} |`,
    `| Tool errors | ${errorCount} |`,
    `| Distinct targets | ${targets.length} |`,
    `| Approver contacts | ${approvers.length > 0 ? approvers.join(", ") : "none"} |`,
    "",
    "## Targets",
    "",
  ];

  if (targets.length === 0) {
    lines.push("- None recorded.");
  } else {
    for (const t of targets) {
      lines.push(`- \`${t}\``);
    }
  }

  lines.push("", "## Activity and Findings Log", "");
  if (records.length === 0) {
    lines.push("No audit records matched the export filter.");
  } else {
    lines.push("| Timestamp | Tool | Target | Authorized | Grant ID | Approver | Outcome | Summary |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of records) {
      lines.push(
        `| ${escapeMdCell(r.timestamp)} | ${escapeMdCell(r.tool)} | ${escapeMdCell(r.target)} | ${r.authorized ? "yes" : "no"} | ${escapeMdCell(r.grant_id ?? "")} | ${escapeMdCell(r.approver_email ?? "")} | ${escapeMdCell(r.outcome)} | ${escapeMdCell(r.summary)} |`
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function buildSarifReport(records, options = {}) {
  const toolVersion = options.toolVersion || "1.0.0";
  const rulesMap = new Map();
  const results = [];

  for (const r of records) {
    const ruleId = ruleIdForRecord(r);
    if (!rulesMap.has(ruleId)) {
      rulesMap.set(ruleId, {
        id: ruleId,
        name: ruleId.replace(/[^a-zA-Z0-9]/g, "_"),
        shortDescription: {
          text: `kali-mcp recorded activity for ${r.tool || "unknown"}`,
        },
      });
    }

    const target = String(r.target || "unspecified");
    const msg = r.summary
      ? `[${r.tool || "unknown"}] (${r.outcome || "ok"}) ${target}: ${r.summary}`
      : `[${r.tool || "unknown"}] (${r.outcome || "ok"}) ${target}`;

    results.push({
      ruleId,
      level: outcomeToSarifLevel(r),
      message: { text: msg },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: target,
            },
          },
          logicalLocations: [
            {
              name: target,
              kind: "host",
            },
          ],
        },
      ],
      properties: {
        timestamp: r.timestamp || null,
        tool: r.tool || null,
        target: r.target || null,
        authorized: Boolean(r.authorized),
        grant_id: r.grant_id ?? null,
        approver_email: r.approver_email ?? null,
        outcome: r.outcome || null,
      },
    });
  }

  return {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "kali-mcp",
            version: toolVersion,
            informationUri: "https://github.com/Fracital/infra",
            rules: [...rulesMap.values()],
          },
        },
        results,
      },
    ],
  };
}

export function exportAuditReport(args = {}, options = {}) {
  const format = String(args.format || "both").trim().toLowerCase();
  if (!["both", "markdown", "sarif"].includes(format)) {
    throw new Error('format must be one of "both", "markdown", or "sarif".');
  }

  const { path: auditPath, records: allRecords, parseErrors } = readAuditRecords({
    auditLogPath: args.audit_log_path || options.auditLogPath,
    env: options.env,
    homeDir: options.homeDir,
  });

  const targetFilter = typeof args.target_filter === "string" ? args.target_filter.trim().toLowerCase() : "";
  const records = targetFilter
    ? allRecords.filter((r) => String(r.target || "").toLowerCase().includes(targetFilter))
    : allRecords;

  const generatedAt = options.generatedAt || new Date().toISOString();
  const markdown =
    format === "both" || format === "markdown"
      ? buildMarkdownReport(records, {
          engagementTitle: args.engagement_title,
          generatedAt,
        })
      : null;

  const sarif =
    format === "both" || format === "sarif"
      ? buildSarifReport(records, {
          toolVersion: options.toolVersion || "1.0.0",
        })
      : null;

  const filesWritten = [];
  if (args.output_dir) {
    const outDir = path.resolve(String(args.output_dir));
    fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
    if (markdown !== null) {
      const mdPath = path.join(outDir, "report.md");
      fs.writeFileSync(mdPath, markdown, { encoding: "utf8", mode: 0o600 });
      filesWritten.push(mdPath);
    }
    if (sarif !== null) {
      const sarifPath = path.join(outDir, "report.sarif.json");
      fs.writeFileSync(sarifPath, `${JSON.stringify(sarif, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      filesWritten.push(sarifPath);
    }
  }

  return {
    format,
    audit_log_path: auditPath,
    record_count: records.length,
    parse_errors: parseErrors,
    files_written: filesWritten,
    ...(markdown !== null ? { markdown } : {}),
    ...(sarif !== null ? { sarif } : {}),
  };
}
