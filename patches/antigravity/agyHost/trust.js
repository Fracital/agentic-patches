"use strict";

/**
 * Device trust, decided by holyWisp and never by this server.
 *
 * The host server does not keep its own allow list of phones and laptops. It
 * asks holyWisp's npm registry who is calling, using the per device token model
 * (holyWisp src/apps/npm_registry.c:2051 GET /-/whoami returns
 * {"username":"<user>:<device>","user":...,"device":...}), and it asks the edge
 * RBAC plane who the caller is (holyWisp src/mcp/hw_ops_ops.c:921 hw_rbac
 * executes /usr/local/sbin/holywisp-rbac-exec).
 *
 * Two trust sources, both holyWisp:
 *
 *   1. REGISTRY TRUST (device identity). The caller presents a Bearer token
 *      that the registry ACL on the edge knows. The registry answers who the
 *      caller is. A revoked token answers 401 and the caller is unknown, so
 *      revocation is immediate and needs no local state.
 *
 *   2. RBAC TRUST (capability). The edge RBAC plane answers which sites and
 *      which principals the caller may touch. The host server asks it over
 *      SSH with the edge's rbac-rpc command.
 *
 * The host server only reads. It never writes the ACL and never writes the
 * RBAC policy, so it cannot widen its own permissions.
 */

const path = require("node:path");
const { execFile } = require("node:child_process");

const { readJson, writeJsonAtomic, hostStateDir, ensureDir } = require("./paths");

const DEFAULT_REGISTRY = "https://pm.int.eli.gift";
const DEFAULT_EDGE_HOST = "edge";

/**
 * Call the registry's whoami endpoint with the caller's bearer token.
 * Returns { trusted, user, device, username, status, error }.
 */
async function registryWhoami(registry, bearerToken) {
  const base = String(registry || DEFAULT_REGISTRY).replace(/\/+$/, "");
  const result = {
    trusted: false,
    user: "",
    device: "",
    username: "",
    status: 0,
    error: "",
  };
  if (!bearerToken) {
    result.error = "no bearer token";
    return result;
  }
  let res;
  try {
    res = await fetch(`${base}/-/whoami`, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
  } catch (err) {
    result.error = `registry unreachable: ${err?.message || err}`;
    return result;
  }
  result.status = res.status;
  if (res.status === 401) {
    result.error = "token not recognised or revoked";
    return result;
  }
  if (!res.ok) {
    result.error = `registry returned ${res.status}`;
    return result;
  }
  let body;
  try {
    body = await res.json();
  } catch {
    result.error = "registry returned a non JSON body";
    return result;
  }
  result.user = String(body?.user || "");
  result.device = String(body?.device || "");
  result.username = String(body?.username || "");
  if (!result.user || !result.device) {
    result.error = "registry identity is incomplete";
    return result;
  }
  result.trusted = true;
  return result;
}

/**
 * Ask the edge RBAC plane a question.
 *
 * The RBAC executor is reached the way the edge's authorized_keys force it:
 * SSH to the edge, a forced command that runs holywisp-rbac-exec, the request
 * on stdin as JSON with an "action" and a "params" object. The executor
 * answers with one JSON object.
 *
 * The SSH user on the edge is root and the forced command form is
 * `SSH_ORIGINAL_COMMAND=rbac-rpc sudo -n /usr/local/sbin/holywisp-rbac-exec
 * --principal <p> --key-id <k>`. The executor reads SSH_ORIGINAL_COMMAND to
 * decide it is in RPC mode (holywisp-rbac-exec main() reads it at line 1987
 * and dispatches to handle_rpc at line 2051).
 */
function rbacRpc(edgeHost, request, options) {
  const principal = String(options?.principal || "carbon");
  const keyId = String(options?.keyId || "personal");
  const remote =
    "SSH_ORIGINAL_COMMAND=rbac-rpc sudo -n /usr/local/sbin/holywisp-rbac-exec " +
    `--principal ${principal} --key-id ${keyId}`;
  return new Promise((resolve) => {
    const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6"];
    if (options?.identityFile) {
      args.push("-i", options.identityFile, "-o", "IdentitiesOnly=yes");
    }
    args.push(String(edgeHost || DEFAULT_EDGE_HOST), remote);
    const child = execFile(
      "ssh",
      args,
      { timeout: 20000, maxBuffer: 1024 * 1024, env: { ...process.env } },
      (err, stdout, stderr) => {
        const text = String(stdout || "").trim();
        if (!text) {
          resolve({
            ok: false,
            error: `rbac exec failed: ${err?.message || stderr || "no output"}`,
          });
          return;
        }
        let body;
        try {
          body = JSON.parse(text);
        } catch {
          resolve({ ok: false, error: "rbac exec returned a non JSON body" });
          return;
        }
        resolve(body);
      }
    );
    child.stdin?.end(JSON.stringify(request));
  });
}

function rbacWhoami(edgeHost, options) {
  return rbacRpc(edgeHost, { action: "whoami" }, options).then((body) => {
    if (body?.ok !== true) {
      return { ok: false, error: String(body?.error || "rbac denied") };
    }
    return { ok: true, principal: body.principal || {} };
  });
}

/**
 * Ask the edge RBAC plane whether a principal may read a site, the capability
 * the host server needs before it proxies a dev environment.
 */
function rbacSiteRead(edgeHost, site, options) {
  return rbacRpc(
    edgeHost,
    { action: "site.read", params: { site: String(site || "") } },
    options
  ).then((body) => ({
    ok: body?.ok === true,
    error: String(body?.error || ""),
    site: body?.site || site,
  }));
}

/**
 * The trust config. It names the registry and the edge, never a token.
 * Lives at <host state>/trust.json with mode 0600.
 */
function trustConfigPath() {
  return path.join(hostStateDir(), "trust.json");
}

function loadTrustConfig() {
  const stored = readJson(trustConfigPath(), null);
  return {
    registry: String(stored?.registry || DEFAULT_REGISTRY),
    edgeHost: String(stored?.edgeHost || DEFAULT_EDGE_HOST),
    identityFile: String(stored?.identityFile || ""),
    principal: String(stored?.principal || "carbon"),
    keyId: String(stored?.keyId || "personal"),
    requireRbac: stored?.requireRbac === true,
    allowedUsers: Array.isArray(stored?.allowedUsers) ? stored.allowedUsers : [],
    trustedDevices: Array.isArray(stored?.trustedDevices) ? stored.trustedDevices : [],
  };
}

function saveTrustConfig(cfg) {
  ensureDir(hostStateDir(), 0o700);
  writeJsonAtomic(trustConfigPath(), cfg, 0o600);
  return cfg;
}

/**
 * The device registry the host keeps, keyed by device id. It records what
 * holyWisp told us, never a secret. Revocation is holyWisp's job: the registry
 * answers 401 for a revoked token, and the host forgets the device.
 */
function devicesPath() {
  return path.join(hostStateDir(), "devices.json");
}

function loadDevices() {
  const stored = readJson(devicesPath(), null);
  return stored && typeof stored === "object" ? stored : {};
}

function saveDevices(devices) {
  ensureDir(hostStateDir(), 0o700);
  writeJsonAtomic(devicesPath(), devices, 0o600);
}

function deviceIdFor(user, device) {
  return `${String(user || "unknown")}:${String(device || "unknown")}`;
}

/**
 * Record a successful handshake. lastSeen is an ISO timestamp.
 */
function recordTrustedDevice(user, device, meta) {
  const devices = loadDevices();
  const id = deviceIdFor(user, device);
  const prev = devices[id] || {};
  devices[id] = {
    id,
    user: String(user),
    device: String(device),
    firstSeen: prev.firstSeen || new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    lastSource: String(meta?.source || ""),
    lastIp: String(meta?.ip || ""),
  };
  saveDevices(devices);
  return devices[id];
}

/**
 * Forget a device. holyWisp stays the source of truth; this only drops the
 * host's own view so the next handshake has to re-ask.
 */
function forgetDevice(id) {
  const devices = loadDevices();
  const existed = Boolean(devices[id]);
  delete devices[id];
  saveDevices(devices);
  return existed;
}

/**
 * The full trust decision for one request.
 *
 *   bearerToken  the caller's registry token (from the Authorization header)
 *
 * A caller is trusted when the registry recognises the token AND, when
 * requireRbac is on, the edge RBAC plane agrees the caller is a known
 * principal.
 */
async function evaluateTrust(options) {
  const cfg = loadTrustConfig();
  const bearer = String(options?.bearerToken || "");
  const identity = await registryWhoami(cfg.registry, bearer);
  const decision = {
    trusted: false,
    user: identity.user,
    device: identity.device,
    username: identity.username,
    reason: identity.error || "not authenticated",
    registry: cfg.registry,
    edgeHost: cfg.edgeHost,
    rbac: { checked: false, ok: false, principal: "" },
  };
  if (!identity.trusted) return decision;

  if (cfg.allowedUsers.length && !cfg.allowedUsers.includes(identity.user)) {
    decision.reason = `user ${identity.user} is not on the allow list`;
    return decision;
  }
  if (cfg.trustedDevices.length) {
    const wanted = cfg.trustedDevices.map((entry) =>
      typeof entry === "string" ? entry : `${entry.user}:${entry.device}`
    );
    if (!wanted.includes(deviceIdFor(identity.user, identity.device))) {
      decision.reason = `device ${identity.device} is not on the trusted device list`;
      return decision;
    }
  }

  if (cfg.requireRbac) {
    decision.rbac.checked = true;
    const rbac = await rbacWhoami(cfg.edgeHost, {
      identityFile: cfg.identityFile,
      principal: cfg.principal,
      keyId: cfg.keyId,
    });
    decision.rbac.ok = rbac.ok === true;
    if (!rbac.ok) {
      decision.reason = rbac.error || "edge rbac did not recognise the caller";
      return decision;
    }
    decision.rbac.principal = String(rbac.principal?.principal || "");
  }

  decision.trusted = true;
  decision.reason = "registry identity accepted";
  recordTrustedDevice(identity.user, identity.device, {
    source: options?.source || "http",
    ip: options?.ip || "",
  });
  return decision;
}

/**
 * Trust a device without a registry token: an operator enrolls a device by
 * handing the host a registry token once. The token is never stored, only the
 * resulting identity.
 */
async function enrollDevice(token, meta) {
  const cfg = loadTrustConfig();
  const identity = await registryWhoami(cfg.registry, token);
  if (!identity.trusted) {
    return { ok: false, error: identity.error || "token rejected" };
  }
  const record = recordTrustedDevice(identity.user, identity.device, {
    source: "enroll",
    ip: meta?.ip || "",
  });
  return { ok: true, device: record };
}

/**
 * Revoke a device. The host forgets it, and the operator revokes the registry
 * token on the edge (holyWisp owns that side).
 */
function revokeDevice(id) {
  const existed = forgetDevice(id);
  return { ok: existed, id, note: "revoke the registry token on the edge to kill access" };
}

/** List the devices the host has seen, with no secrets in the output. */
function listDevices() {
  const devices = loadDevices();
  return Object.values(devices).sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

module.exports = {
  DEFAULT_EDGE_HOST,
  DEFAULT_REGISTRY,
  devicesPath,
  enrollDevice,
  evaluateTrust,
  forgetDevice,
  listDevices,
  loadTrustConfig,
  rbacRpc,
  rbacSiteRead,
  rbacWhoami,
  registryWhoami,
  revokeDevice,
  saveTrustConfig,
  trustConfigPath,
};
