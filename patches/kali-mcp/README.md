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
- `audit_site_holt`: audits an authorized site for proxy and transport fingerprints using the Lightspeed-style T1/T2 rubric (Holt API mode or direct local fetch mode).
- `audit_script_inspect`: statically inspects a script or WASM binary for obfuscation and proxy transport markers (zero network when given `source` or `path`; enforces scope gate first when given `url`).

### Site Auditor (`audit_site_holt` and `audit_script_inspect`)

#### `audit_site_holt` arguments

| Argument | Required | Default | Description |
| --- | --- | --- | --- |
| `url` | yes | - | Authorized `http://` or `https://` target URL to audit. |
| `threshold` | no | `"strict"` | Blocking threshold preset: `"strict"` (`47`), `"balanced"` (`60`), or `"lenient"` (`75`). |
| `nocache` | no | `false` | When `true`, bypasses the Holt filter API cache. |
| `mode` | no | `"holt"` | `"holt"` posts to `https://fracit.al/_holt/api/filter/check` and feeds the response into `scoreSite` and `buildVerdict`. `"local"` fetches the page, inline/external scripts, and WASM directly through `proxyFetch`, runs `parsePage`, `inspectScriptContent`, and `inspectWasm`, then builds the verdict. |
| `resume` | no | `false` | When `true`, continues a previously challenge-gated audit using the captured session cookies and resume headers. |

#### `audit_script_inspect` arguments

| Argument | Required | Default | Description |
| --- | --- | --- | --- |
| `source` | one of `source`, `path`, `url` | - | Raw JavaScript source text. Inspected statically with zero network access. |
| `path` | one of `source`, `path`, `url` | - | Local script or `.wasm` file path. Read from disk and inspected with zero network access. |
| `url` | one of `source`, `path`, `url` | - | Authorized remote script or `.wasm` URL. Calls `enforceScope(host)` before fetching. |

#### T1 and T2 scoring rubric

The auditor classifies targets using a two-tier rubric modeled on Lightspeed-style proxy filtering:

- **Tier 1 (T1) hard signatures**: definitive proxy, transport, or web-unblocker markers such as `uv$config`, service-worker proxy bootstrap hooks, bare-mux/wisp transport identifiers, or known proxy WASM imports. A Tier 1 hit short-circuits scoring immediately and returns `verdict: "BLOCK"` with `score: 100` regardless of the configured threshold.
- **Tier 2 (T2) weighted heuristics**: additive signals from HTML structure, obfuscation score, packer signatures, high-entropy string literals, iframe/script patterns, WASM sections/strings, and game/proxy indicators. Each detector contributes points to the cumulative score; when no T1 hit occurs, the verdict is `"BLOCK"` if the score meets or exceeds the active threshold and `"ALLOW"` otherwise.

#### Threshold presets

| Preset | Threshold score | Intended use |
| --- | --- | --- |
| `strict` | `47` | Default; flags sites with moderate proxy or obfuscation signals. |
| `balanced` | `60` | Reduces false positives on obfuscated but non-proxy sites. |
| `lenient` | `75` | Blocks only high-confidence proxy and transport fingerprints. |

#### Verdict shape

`audit_site_holt` returns a structured JSON object with:

- `verdict`: `"ALLOW"`, `"BLOCK"`, `"CHALLENGE_GATED"`, or `"ERROR"` (non-2xx upstream responses return a structured verdict carrying `page.httpStatus` instead of throwing raw).
- `summary`, `threshold`, `liveConfidence`, `tier1`, `proxy`, `game`, `trace`, `detectors`: scoring breakdown from `scoreSite` and `buildVerdict`.
- `page`: `{ title, hostAfterRedirects, sizeBytes, latencyMs, httpStatus, parsed: { scripts, frames, wasm, links } }`.
- `deobfuscationFindings`, `wasmFindings`, `reasons`, `remediation`: actionable findings and remediation notes.
- `scope`: `{ domain, mode, grant_id, approver_email }` from `enforceScope`.

#### Challenge-gated targets

The auditor detects CAPTCHA, Turnstile, Anubis, and proof-of-work gates via `detectChallengeGate` and never attempts to solve or bypass them automatically. When a target is gated, `audit_site_holt` stores the session cookies and returns `verdict: "CHALLENGE_GATED"` with the gate kind, `challengeUrl`, and `resumeHeaders` in `challenge` and `reasons`. Complete the challenge in the visible browser, then re-run `audit_site_holt` with `resume: true` to continue on the post-challenge session state.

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
node --test patches/kali-mcp/test/siteAuditor.test.mjs
```
