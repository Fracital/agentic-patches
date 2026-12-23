# agy-host: the Antigravity host server

One long running service on devbox that serves the Antigravity web frontend,
keeps itself updated, exposes the agentic patches' remote MCP server, and
decides trust with holyWisp.

## Run it

```sh
./run.sh                      # http://127.0.0.1:8781
node main.js --port 8790      # another port
```

As a user service:

```sh
install -Dm644 agy-host.service ~/.config/systemd/user/agy-host.service
systemctl --user enable --now agy-host
systemctl --user status agy-host
```

The unit is `agy-host.service` in this directory. It sets:

| Variable              | Value                                       |
| --------------------- | ------------------------------------------- |
| `AGY_PATCH_DIR`       | `/home/dev/.local/share/antigravity-patch`  |
| `AGY_HOST_STATE`      | `/home/dev/.local/state/agy-host`            |
| `HOME`                | `/home/dev`                                 |

## Routes

| Route                    | What it does                                              |
| ------------------------ | --------------------------------------------------------- |
| `GET /health`            | health check: language server, patch revision, updater state |
| `GET /version`           | the frontend version and the patch revision                 |
| `GET /`                  | the frontend HTML with the agentic patches injected        |
| `GET /__agy/patches.js`  | the patch loader the frontend runs                          |
| `GET /__agy/patches.css` | live.css from the runtime patch dir                         |
| `GET /__agy/live.js`     | live.js from the runtime patch dir                          |
| `GET /__agy/backgrounds.js` | backgrounds.js from the runtime patch dir                |
| `GET /__agy/rev`         | the patch revision string                                   |
| `GET /__agy/devices`     | the devices the host has seen (trusted callers only)        |
| `GET /__agy/trust`       | the trust decision for this caller                          |
| `POST /mcp`              | the remote MCP server (Streamable HTTP, bearer auth)        |

Everything else is proxied to the language server on its loopback port, so the
browser sees one origin.

## How the frontend gets its token

The frontend is served by the language server. The host proxies it and rewrites
the index HTML.

The bootstrap flow, confirmed against the live language server on
`127.0.0.1:46701`:

1. The IDE navigates to `http://127.0.0.1:46701/#t=<bootstrapToken>`.
2. The frontend reads the fragment, then calls `POST /auth` with
   `{"bootstrapToken": "<token>"}`.
3. The language server answers `{"sessionToken": "<csrf>"}` and the frontend
   stores it in `localStorage` under `agy_session_csrf_token`.

So the host mints a bootstrap token with the daemon CSRF token and puts it in
the page:

```sh
curl -s -X POST -H "x-codeium-csrf-token: <csrfToken>" \
  http://127.0.0.1:46701/auth/mint
# {"bootstrapToken":"..."}
```

`POST /auth` checks the `Origin` header against the language server's own
address and answers `403 Forbidden Origin` for anything else. The proxy
therefore rewrites `Origin` to `http://127.0.0.1:<ls port>` on the way up and
the browser's own origin on the way back. Verified:

| Origin                        | Result |
| ----------------------------- | ------ |
| `http://127.0.0.1:46701`     | 200    |
| `http://127.0.0.1:8781`      | 403    |
| `http://localhost:46701`      | 401    |
| `null`                        | 403    |

The CSRF token itself is never read from `window.__APP_CONFIG__.csrfToken`.
The frontend has a fallback that fetches the page and regexes
`"csrfToken":"..."` out of the HTML body, then stores it in
`localStorage.agy_session_csrf_token`. Every API call then sends it in the
`x-codeium-csrf-token` header. There is no `x-antigravity-csrf-token` in the
bundle.

## Trust: holyWisp decides, the host only reads

The host keeps no allow list of its own. It asks holyWisp.

### 1. Registry trust (device identity)

The registry ACL on the edge is `/var/lib/holywisp/npm/acl.conf`, one line per
device:

```
<sha256_hex> <user> <device> <key_id> <scopes> <revoked>
```

The plaintext tokens live on devbox in
`/home/dev/.config/holywisp/npm-tokens.txt` (mode 0600), one per device:

```
vida:devbox (k_vida_devbox) scopes=* token=hwnpm_<hex>
```

The caller presents its token as `Authorization: Bearer <token>` (also accepted
as `X-Agy-Token: <token>` or `?token=<token>` via `bearerFrom()` in
`server.js`). The host calls `GET /-/whoami` (`registryWhoami()` in `trust.js`):

```http
GET /-/whoami HTTP/1.1
Host: pm.int.eli.gift
Authorization: Bearer <token>
```

```sh
curl -s -H "Authorization: Bearer <token>" https://pm.int.eli.gift/-/whoami
# {"username":"vida:laptop","user":"vida","device":"laptop"}
```

A token the ACL does not know, or one marked revoked, answers `401`. The host
treats that as unknown (`{"error":"not_trusted"}`), so revocation is immediate
and the host has no state to reconcile.

### 2. RBAC trust (capability)

The edge RBAC plane is reached over SSH using the forced command
`holywisp-rbac-exec` (`rbacRpc()` in `trust.js`), with the JSON request on
stdin:

```sh
echo '{"action":"whoami"}' | ssh -o BatchMode=yes -o ConnectTimeout=6 edge \
  'SSH_ORIGINAL_COMMAND=rbac-rpc sudo -n /usr/local/sbin/holywisp-rbac-exec --principal carbon --key-id personal'
```

It answers with the principal, its sites, its domains and its permissions:

```json
{"ok": true, "principal": {"principal": "carbon", "role": "tenant_admin",
 "sites": ["achroma"], "allowedDomains": ["achromaon.top", "*.achromaon.top"],
 "permissions": ["whoami", "site.list", "site.read", ...]}}
```

For site-level checks, `rbacSiteRead()` sends
`{"action":"site.read","params":{"site":"<site>"}}` over the same command. The
host never writes the ACL and never writes the RBAC policy, so it cannot widen
its own permissions. `requireRbac` defaults to `false` in `trust.json`; set it
to `true` to require the SSH RBAC check after registry identity passes.

### The handshake a trusted phone or laptop does

1. The device has a registry token (from `npm-tokens.txt` on devbox, or issued
   on the edge).
2. The device sends `Authorization: Bearer <token>` (or `X-Agy-Token` /
   `?token=`) with the request.
3. The host calls `GET /-/whoami` on the registry.
4. If `requireRbac` is `true`, the host runs the `holywisp-rbac-exec` `whoami`
   RPC over SSH.
5. On success, the host records the device in `<state>/devices.json` (mode
   0600) and serves the page.

To revoke: revoke the token in the edge's ACL. The next request answers 401
and the device is out. To inspect the host's own view:

```sh
curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:8781/__agy/devices
```

See `TRUST.md` for the full request/response table and config fields.

### Config

`<state>/trust.json` (mode 0600), written with `saveTrustConfig`:

```json
{
  "registry": "https://pm.int.eli.gift",
  "edgeHost": "edge",
  "identityFile": "",
  "principal": "carbon",
  "keyId": "personal",
  "requireRbac": false,
  "allowedUsers": [],
  "trustedDevices": []
}
```

`allowedUsers` and `trustedDevices` are optional narrowings on top of the
registry identity. They are empty by default, so every device the registry
knows is welcome.

## Provisioning a `.int` site via `hw_service_add`

The host binds to `127.0.0.1:8781` by default and does not terminate TLS. To
expose it behind holyWisp on the internal wildcard domain (`*.int.eli.gift`,
which resolves to `91.199.82.174`), use the `hw_service_add` MCP tool (defined
in holyWisp `src/mcp/hw_ops_service.c`):

```json
{
  "kind": "site",
  "name": "agy-host",
  "proxyPass": "http://<devbox-reachable-ip>:8781",
  "listenPort": 443,
  "dryRun": true
}
```

Key behavior from `hw_service_add`:

- Omitting `serverNames` defaults to `["agy-host.int.eli.gift"]`.
- For `*.int.eli.gift` hostnames, `visibility` defaults to `"private"`, which
  applies the wgop/divide IP ACL and blocks Wisp clients.
- `dryRun: true` returns the `renderedConfig` without touching the edge. Re-run
  with `dryRun: false` to write `/etc/holywisp/sites-available/agy-host.conf`,
  validate with `holywisp -t` (rolling back on error), enable the symlink, and
  reload.
- Only pass `visibility: "public"` if you intentionally want public access,
  and never combine that with `--no-trust`.
- Responses include `liveUrl` (`https://agy-host.int.eli.gift/`) and a
  `liveAt` summary.

If `agy-host` is bound to `127.0.0.1:8781` on devbox, the edge cannot reach
loopback directly; either bind to the private interface the edge can reach or
forward the port over a tunnel before setting `proxyPass`.

## Browser vs Electron limits

Serving the web frontend through `agy-host` gives a browser the same language
server API and renderer patch bundle, but it is not identical to the Electron
desktop app:

- **No Electron IPC or preload bridge:** Renderer code has no `ipcRenderer` or
  `preload.js` bridge. Native dialogs, OS tray, menu bar, and multi-window
  Electron features (such as `multiMonitor.js`) do not exist in a browser tab.
- **No main-process patch hooks:** The host loads `/__agy/live.js` via `fetch`
  and `new Function(text)()` (`frontend.js`) instead of Electron's
  `webContents.executeJavaScript`. Main-process modules (`mainLive.js`,
  `voiceAgentMain.js`, etc.) do not run inside the browser.
- **No direct local filesystem or shell access:** All workspace, terminal, and
  agent operations go through the language server Connect RPCs or `POST /mcp`.
- **Single-origin HTTP proxy constraints:** The language server rejects
  `POST /auth` when `Origin` does not match `http://127.0.0.1:<ls port>`, so
  `server.js` rewrites `Origin` and `Host` on upstream requests and forces
  `accept-encoding: identity` so compressed bytes are never forwarded without
  `content-encoding`.
- **Hub language server updates are separate:** The hub binaries under
  `~/.antigravity-hub-server/bin/<version>-x64/language_server` are not updated
  by `updater.js`. Use `findPatchedHubLanguageServers()` to skip unpatched
  binaries; note also that `dist/remote/bootstrapScript.js` inside `app.asar`
  (patched by `core/asar.mjs`) is what downloads/replaces remote
  `language_server` binaries in `agy_install()`.
- **No TLS or built-in internet hardening:** `agy-host` defaults to
  `127.0.0.1` and relies on holyWisp (or another reverse proxy) for TLS and
  network ACLs. Do not run `--no-trust` on a network-exposed address.

## Self update

The host keeps itself current so the frontend it serves is the latest one.

- Upstream manifest:
  `https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-x64-linux.yml`
- The existing updater `/home/dev/bin/antigravity-update` does the download
  and the patching. The host calls it and owns the swap.
- Cadence: every 360 minutes by default (`--update-cadence N`), plus a check
  two seconds after start.

The update path:

1. Read the remote version from the manifest.
2. Run the updater, which stages into `<install>.staged`.
3. Patch and verify the staged `language_server` with
   `patch_ls_custom_models.mjs` (`patched` or `already_patched` are accepted).
4. Verify the staged install: the `app.asar` and the language server binary
   have to exist and the version has to parse.
5. Swap: the old install moves to `<install>.prev`, the staged one moves in.
6. Verify the live install again.
7. If the live install is broken, roll back: the broken one moves to
   `<install>.failed` and `<install>.prev` moves back in.

If any step before the swap fails, the old install stays in place and the host
keeps serving it. The update state lives in `<state>/update-state.json` and
`GET /health` reports it.

## Tests

```sh
cd /home/dev/src/agentic-patches && node --test tests/agyHost.test.mjs
```

21 tests covering version comparison, patch injection, the app config rewrite,
the registry identity check, the health check, the trust refusal, proxying and
Connect RPC forwarding, the patch asset routes, the swap and rollback, staged
language server patching, hub language server discovery, install verification,
the update check, and the daemon handshake lookup.
