# The trust handshake

The Antigravity host serves a real frontend, so it needs to know who is
asking before it hands over the language server. The decision is not the
host's own: it comes from holyWisp, which owns the device registry and the
RBAC rules.

Two separate questions, answered by two different systems.

## 1. Is this device known?

The registry is holyWisp's device registry. The host asks it with the
bearer token the browser sent.

The exact call, from `trust.js` `registryWhoami()`:

```http
GET /-/whoami HTTP/1.1
Host: <registry host>
Authorization: Bearer <the device's registry token>
```

The registry answers with the identity:

```json
{"user":"vida","device":"laptop","username":"vida:laptop"}
```

A 401 means the token is not recognised or has been revoked. The host
answers the browser with 401 and `{"error":"not_trusted"}`.

The token reaches the host three ways, checked in this order
(`bearerFrom()` in `server.js:124`):

1. `Authorization: Bearer <token>`
2. `X-Agy-Token: <token>`
3. `?token=<token>` in the query string

## 2. Is this principal allowed to do this?

The registry says who the device is. holyWisp's RBAC says what that
principal may do. The host asks the edge over SSH, using the forced
command `holywisp-rbac-exec`.

The exact call, from `trust.js` `rbacRpc()`:

```sh
ssh -o BatchMode=yes -o ConnectTimeout=6 <edge host> \
  'SSH_ORIGINAL_COMMAND=rbac-rpc sudo -n /usr/local/sbin/holywisp-rbac-exec --principal carbon --key-id personal'
```

The request goes in on stdin, one JSON object:

```json
{"action":"whoami"}
```

The edge answers with one JSON object on stdout, wrapped in `ok` and
`principal`. A live answer from this box, trimmed:

```json
{"ok":true,"principal":{
  "principal":"carbon","role":"tenant_admin","unixUser":"deploy-carbon","enabled":true,
  "sites":["achroma"],"sitePrefixes":["achroma-"],"maxSites":5,
  "allowedUpstreams":["172.16.5.224"],"allowedStaticRoots":["/srv/edge-sites/achroma"],
  "allowedDomains":["achromaon.top","*.achromaon.top","byod.achromaon.top","achroma.internal"],
  "allowCustomDomains":true,
  "permissions":["whoami","site.list","site.read","site.create","site.update","site.delete",
    "site.toggle","deploy.static","edge.reload","logs.read","stats.read","user.list",
    "user.grant","user.revoke","key.add","key.remove","domain.list","domain.add",
    "domain.remove","domain.switch","domain.verify","domain.transfer"],
  "createdBy":"seed","keyIds":["personal","primary"],"ownedSites":["achroma"]}}
```

`requireRbac` decides whether this second check runs. With it off, a known
device is enough. With it on, the RBAC answer has to name a principal, and
that principal's permissions have to cover what the request wants.

## 3. What the host does with the answer

`evaluateTrust()` in `trust.js:261` runs the checks in order:

1. The registry has to recognise the token. If not: not trusted, and the
   host does not go near the edge.
2. If `allowedUsers` is set, the user has to be on it.
3. If `trustedDevices` is set, the `user:device` pair has to be on it.
4. If `requireRbac` is set, the edge has to name a principal. The
   principal's `permissions` list is then checked against what the request
   asks for.

Only when all of that passes does the host serve the frontend.

## 4. What the browser sees

| Situation | Status | Body |
| --- | --- | --- |
| No token | 401 | `{"error":"not_trusted","reason":"no bearer token"}` |
| Token not in the registry | 401 | `{"error":"not_trusted","reason":"token not recognised or revoked"}` |
| Known device, RBAC refuses | 401 | `{"error":"not_trusted","reason":"edge rbac did not recognise the caller"}` |
| Known and allowed | 200 | the frontend HTML |

## 5. The config file

The trust config lives at `$AGY_HOST_STATE/trust.json`, or
`~/.local/state/agy-host/trust.json` by default. It is written with mode
0600, because it holds the registry address and the allow lists.

```json
{
  "registry": "https://<registry host>",
  "edgeHost": "edge",
  "requireTrust": true,
  "requireRbac": false,
  "allowedUsers": [],
  "trustedDevices": []
}
```

## 6. Turning trust off

`--no-trust` sets `requireTrust` to false. Every request is then served
without a check. It exists for local development and for the browser test.
It is not how the host should run on a network.

The host binds to 127.0.0.1 by default. The edge reaches it over the LAN
address instead, so the trust check is the only thing between the internet
and the language server.
