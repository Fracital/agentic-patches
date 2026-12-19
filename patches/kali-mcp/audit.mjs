import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getDefaultAuditLogPath(env = process.env, homeDir = os.homedir()) {
  if (env.KALI_AUDIT_LOG && String(env.KALI_AUDIT_LOG).trim()) {
    return path.resolve(String(env.KALI_AUDIT_LOG).trim());
  }
  return path.join(homeDir, ".local", "state", "kali-mcp", "audit.jsonl");
}

export function appendAuditRecord(record, options = {}) {
  const logPath = options.auditLogPath || getDefaultAuditLogPath(options.env, options.homeDir);
  const dir = path.dirname(logPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const entry = {
    timestamp: record.timestamp || new Date().toISOString(),
    tool: String(record.tool || "unknown"),
    target: record.target === undefined || record.target === null ? "" : String(record.target),
    authorized: Boolean(record.authorized),
    grant_id: record.grant_id ?? null,
    approver_email: record.approver_email ?? null,
    outcome: String(record.outcome || "ok"),
    summary: String(record.summary || ""),
  };

  const line = `${JSON.stringify(entry)}\n`;
  const existed = fs.existsSync(logPath);
  fs.appendFileSync(logPath, line, { encoding: "utf8", mode: 0o600 });
  if (!existed) {
    try {
      fs.chmodSync(logPath, 0o600);
    } catch {
      // Best-effort permission hardening on platforms that ignore chmod.
    }
  }
  return { entry, path: logPath };
}

export function readAuditRecords(options = {}) {
  const logPath = options.auditLogPath || getDefaultAuditLogPath(options.env, options.homeDir);
  if (!fs.existsSync(logPath)) {
    return { path: logPath, records: [], parseErrors: 0 };
  }
  const raw = fs.readFileSync(logPath, "utf8");
  const records = [];
  let parseErrors = 0;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        records.push(parsed);
      } else {
        parseErrors += 1;
      }
    } catch {
      parseErrors += 1;
    }
  }
  return { path: logPath, records, parseErrors };
}
