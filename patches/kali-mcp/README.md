# kali-mcp

Authorized security-assessment MCP server (stdio JSON-RPC 2.0, Node ESM, zero external npm dependencies).

Every remote assessment tool enforces target authorization through `proxygate` before opening any network connection and records every invocation in an append-only JSONL audit log.

## Tools

### Scope gate and authorization

- `scope_status`: reads active grants from the `proxygate` cache file and the local offline grant store, lists authorized domains, and optionally checks a specific domain or refreshes the cache via `proxygate cache`.
- `scope_check`: runs `proxygate check --domain <host> --json` and returns the parsed authorization decision.
- `scope_authorize`: structured disclaimer and consent tool. Validates required written authorization fields (`confirmation` or `consent` set to `"yes"`, `approver_name`, valid `approver_email`, non-empty `domains`, future `window_end`, optional `authorization_ref`, `techniques_allowed`, `rules_of_engagement`) before recording a grant to `ESTROHELP_API_BASE/api/account/authorizations` or the local offline grant store. Reusing an active `authorization_ref` expands its domain list.

### Authorized recon and assessment

All remote tools call `enforceScope(host)` first and route HTTP traffic through `ALL_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY` when set (including `socks5h://`, `socks5://`, and `http://` CONNECT proxies).

- `recon_dns`: DNS `A`, `AAAA`, `MX`, `TXT`, `NS`, and `CNAME` lookup plus reverse `PTR` lookup via `node:dns/promises`.
- `recon_rdap`: RDAP domain or IP registration lookup against `https://rdap.org/`.
- `recon_crtsh`: Certificate Transparency subdomain discovery via `https://crt.sh/?q=%.<domain>&output=json` (normalized and deduplicated).
- `recon_http_tls`: HTTP response headers, status, redirect chain (with scope enforcement on cross-host redirects), and TLS certificate metadata (subject, issuer, SANs, validity, protocol, cipher) via `node:tls`.
- `recon_port_banner`: bounded TCP connect and optional initial banner grab over an explicit host and port list (`node:net`, configurable timeout, max 64 ports per call).
- `securitytrails_query`: SecurityTrails v1 API client (`domain_info`, `subdomains`, `dns_history`, `associated_domains`) using `SECURITYTRAILS_API_KEY`.
- `report_export`: exports recorded session findings from the JSONL audit log into Markdown and SARIF 2.1.0 JSON (optionally writing `report.md` and `report.sarif.json` to `output_dir`).

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PROXYGATE_BIN` | no | `proxygate` | Path or binary name of the `proxygate` CLI. |
| `KALI_SCOPE_GATE` | no | enforced | Set to `off` to disable the scope gate for local lab mode. Logs a loud warning on stderr at startup. |
| `KALI_AUDIT_LOG` | no | `~/.local/state/kali-mcp/audit.jsonl` | Path to the JSONL audit log file (created with mode `0600`). |
| `ESTROHELP_API_BASE` | no | unset | Base URL of the estrohelp API for `scope_authorize` (for example `https://estrohelp.example.com`). When unset, grants are stored locally. |
| `ESTROHELP_API_KEY` | no | unset | Bearer token for `ESTROHELP_API_BASE`. |
| `SECURITYTRAILS_API_KEY` | for `securitytrails_query` | unset | SecurityTrails API key sent in the `APIKEY` request header. |
| `ALL_PROXY`, `HTTPS_PROXY`, `HTTP_PROXY` | no | unset | Optional proxy URL (`socks5h://`, `socks5://`, or `http://`) used for outbound assessment requests. |
| `PROXYGATE_CACHE_FILE` | no | `~/.cache/proxygate/grants.json` | Optional override for the `proxygate` grant cache path read by `scope_status`. |
| `KALI_LOCAL_GRANTS_FILE` | no | `~/.local/state/kali-mcp/local-grants.json` | Local offline grant store path used by `scope_authorize` and `scope_status`. |

## Gate contract

Before any network-touching tool executes, `enforceScope(domain)` runs:

```sh
"${PROXYGATE_BIN:-proxygate}" check --domain <domain> --json
```

- Exit `0`: authorized. Tool runs and records `grant_id` and `approver_email` in the audit log.
- Exit `3`: denied. Tool refuses to run and records `outcome: "denied"`.
- Exit `4`, any other non-zero exit, or spawn error: fail closed. Tool refuses to run and records `outcome: "gate_error"`.
- `KALI_SCOPE_GATE=off`: bypasses `proxygate` for local lab testing and writes a loud warning to stderr on startup.

## Audit log format

Every tool invocation appends one JSON object per line to `KALI_AUDIT_LOG` (mode `0600`):

```json
{"timestamp":"2026-12-19T21:40:00.000Z","tool":"recon_dns","target":"example.com","authorized":true,"grant_id":42,"approver_email":"owner@example.com","outcome":"ok","summary":"Resolved A(1), MX(2)"}
```

## How to run

Run directly via the launcher script:

```sh
./patches/kali-mcp/run.sh
```

Or register in an MCP client configuration:

```json
{
  "mcpServers": {
    "kali-mcp": {
      "command": "/home/dev/src/agentic-patches/patches/kali-mcp/run.sh",
      "env": {
        "PROXYGATE_BIN": "proxygate"
      }
    }
  }
}
```

## Verification

```sh
node --check patches/kali-mcp/server.mjs
node --test patches/kali-mcp/test/kaliMcp.test.mjs
```
