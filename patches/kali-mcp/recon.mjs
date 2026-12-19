import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import { appendAuditRecord } from "./audit.mjs";
import { connectTcp, proxyFetch } from "./net.mjs";
import { enforceScope, normalizeTargetHost } from "./scope.mjs";

const MAX_PORTS_PER_CALL = 64;
const MAX_REDIRECTS_CAP = 10;
const SECURITY_HEADERS = [
  "strict-transport-security",
  "content-security-policy",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
  "server",
  "x-powered-by",
];

function sanitizeBanner(buf) {
  let out = "";
  for (const byte of buf) {
    if (byte === 0x09 || byte === 0x0a || byte === 0x0d || (byte >= 0x20 && byte <= 0x7e)) {
      out += String.fromCharCode(byte);
    } else {
      out += ".";
    }
  }
  return out.trim();
}

async function gateAndAudit(toolName, rawTarget, options, fn) {
  const target = normalizeTargetHost(rawTarget) || String(rawTarget || "");
  let gate;
  try {
    gate = await enforceScope(rawTarget, options);
  } catch (err) {
    const outcome = err?.code === "SCOPE_DENIED" ? "denied" : "gate_error";
    appendAuditRecord(
      {
        tool: toolName,
        target,
        authorized: false,
        grant_id: err?.checkResult?.grant_id ?? null,
        approver_email: err?.checkResult?.approver_email ?? null,
        outcome,
        summary: err?.message || String(err),
      },
      options
    );
    throw err;
  }

  try {
    const { result, summary } = await fn(gate);
    appendAuditRecord(
      {
        tool: toolName,
        target: gate.domain,
        authorized: true,
        grant_id: gate.grant_id ?? null,
        approver_email: gate.approver_email ?? null,
        outcome: "ok",
        summary,
      },
      options
    );
    return {
      ...result,
      scope: {
        domain: gate.domain,
        mode: gate.mode,
        grant_id: gate.grant_id ?? null,
        approver_email: gate.approver_email ?? null,
      },
    };
  } catch (err) {
    appendAuditRecord(
      {
        tool: toolName,
        target: gate.domain,
        authorized: true,
        grant_id: gate.grant_id ?? null,
        approver_email: gate.approver_email ?? null,
        outcome: "error",
        summary: err?.message || String(err),
      },
      options
    );
    throw err;
  }
}

export async function runReconDns(args = {}, options = {}) {
  const domain = String(args.domain || "").trim();
  if (!domain) throw new Error("domain is required.");

  const dnsClient = options.dnsClient || dns;
  const requestedTypes =
    Array.isArray(args.record_types) && args.record_types.length > 0
      ? args.record_types.map((t) => String(t).trim().toUpperCase())
      : ["A", "AAAA", "MX", "TXT", "NS", "CNAME"];
  const includePtr = args.include_ptr !== false;

  return gateAndAudit("recon_dns", domain, options, async (gate) => {
    const host = gate.domain;
    const records = {};
    const errors = {};

    const resolvers = {
      A: () => dnsClient.resolve4(host),
      AAAA: () => dnsClient.resolve6(host),
      MX: () => dnsClient.resolveMx(host),
      TXT: async () => (await dnsClient.resolveTxt(host)).map((parts) => parts.join("")),
      NS: () => dnsClient.resolveNs(host),
      CNAME: () => dnsClient.resolveCname(host),
    };

    for (const rtype of requestedTypes) {
      const fn = resolvers[rtype];
      if (!fn) {
        errors[rtype] = `Unsupported record type: ${rtype}`;
        continue;
      }
      try {
        records[rtype] = await fn();
      } catch (err) {
        if (err?.code === "ENODATA" || err?.code === "ENOTFOUND" || err?.code === "ESERVFAIL") {
          records[rtype] = [];
        } else {
          records[rtype] = [];
          errors[rtype] = err?.code || err?.message || String(err);
        }
      }
    }

    const ptr = {};
    if (includePtr) {
      const ips = [...(records.A || []), ...(records.AAAA || [])].slice(0, 10);
      for (const ip of ips) {
        try {
          ptr[ip] = await dnsClient.reverse(ip);
        } catch {
          ptr[ip] = [];
        }
      }
    }

    const counts = Object.entries(records)
      .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
      .map(([k, arr]) => `${k}(${arr.length})`);

    return {
      result: {
        domain: host,
        records,
        ptr,
        ...(Object.keys(errors).length > 0 ? { errors } : {}),
      },
      summary: counts.length > 0 ? `Resolved ${counts.join(", ")}` : "No DNS records found",
    };
  });
}

export async function runReconRdap(args = {}, options = {}) {
  const target = String(args.target || args.domain || "").trim();
  if (!target) throw new Error("target is required.");

  return gateAndAudit("recon_rdap", target, options, async (gate) => {
    const host = gate.domain;
    const isIp = net.isIP(host) !== 0;
    const lookupType = args.type === "ip" || args.type === "domain" ? args.type : isIp ? "ip" : "domain";
    const url = `https://rdap.org/${lookupType}/${encodeURIComponent(host)}`;

    const resp = await proxyFetch(
      url,
      {
        method: "GET",
        headers: { Accept: "application/rdap+json, application/json" },
      },
      options
    );
    if (!resp.ok) {
      throw new Error(`RDAP lookup failed with HTTP ${resp.status} for ${host}`);
    }
    const data = await resp.json();

    const nameservers = Array.isArray(data.nameservers)
      ? data.nameservers.map((ns) => ns?.ldhName).filter(Boolean)
      : [];
    const events = Array.isArray(data.events)
      ? data.events.map((ev) => ({ action: ev?.eventAction || "", date: ev?.eventDate || "" }))
      : [];
    const entities = Array.isArray(data.entities)
      ? data.entities.map((ent) => ({
          handle: ent?.handle || null,
          roles: Array.isArray(ent?.roles) ? ent.roles : [],
        }))
      : [];

    return {
      result: {
        target: host,
        type: lookupType,
        url,
        handle: data.handle || null,
        ldhName: data.ldhName || null,
        status: Array.isArray(data.status) ? data.status : [],
        events,
        nameservers,
        entities,
      },
      summary: `RDAP ${lookupType} lookup ok (${nameservers.length} nameservers, ${events.length} events)`,
    };
  });
}

export async function runReconCrtsh(args = {}, options = {}) {
  const domain = String(args.domain || "").trim();
  if (!domain) throw new Error("domain is required.");
  const limit = Math.max(1, Math.min(5000, Number(args.limit) || 500));

  return gateAndAudit("recon_crtsh", domain, options, async (gate) => {
    const host = gate.domain;
    const url = `https://crt.sh/?q=${encodeURIComponent(`%.${host}`)}&output=json`;

    const resp = await proxyFetch(
      url,
      {
        method: "GET",
        headers: { Accept: "application/json" },
      },
      options
    );
    if (!resp.ok) {
      throw new Error(`crt.sh query failed with HTTP ${resp.status} for ${host}`);
    }
    const raw = await resp.json();
    const entries = Array.isArray(raw) ? raw : [];
    const subSet = new Set();

    for (const item of entries) {
      const nv = typeof item?.name_value === "string" ? item.name_value : "";
      for (const line of nv.split(/\r?\n/)) {
        const cleaned = line.trim().toLowerCase().replace(/^\*\./, "").replace(/\.+$/, "");
        if (!cleaned) continue;
        if (cleaned === host || cleaned.endsWith(`.${host}`)) {
          subSet.add(cleaned);
        }
      }
    }

    const sorted = [...subSet].sort();
    const truncated = sorted.length > limit;
    const subdomains = truncated ? sorted.slice(0, limit) : sorted;

    return {
      result: {
        domain: host,
        total_entries: entries.length,
        unique_count: sorted.length,
        truncated,
        subdomains,
      },
      summary: `Found ${sorted.length} unique subdomains from ${entries.length} CT entries`,
    };
  });
}

function parseSanList(subjectaltname) {
  if (typeof subjectaltname !== "string" || !subjectaltname.trim()) return [];
  return subjectaltname
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function inspectTlsCertificate(host, port, options = {}) {
  const timeoutMs = options.timeoutMs ?? 8000;
  const rawSocket = await connectTcp(host, port, {
    timeoutMs,
    env: options.env,
  });

  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket: rawSocket,
      servername: net.isIP(host) ? undefined : host,
      rejectUnauthorized: false,
    });
    const timer = setTimeout(() => {
      tlsSocket.destroy();
      reject(new Error(`TLS handshake timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    tlsSocket.once("secureConnect", () => {
      clearTimeout(timer);
      const cert = tlsSocket.getPeerCertificate(false) || {};
      const cipher = tlsSocket.getCipher() || {};
      const protocol = tlsSocket.getProtocol() || null;
      const authorized = tlsSocket.authorized;
      const authorizationError = tlsSocket.authorizationError || null;
      tlsSocket.end();
      resolve({
        subject: cert.subject || null,
        issuer: cert.issuer || null,
        sans: parseSanList(cert.subjectaltname),
        validFrom: cert.valid_from || null,
        validTo: cert.valid_to || null,
        serialNumber: cert.serialNumber || null,
        fingerprint256: cert.fingerprint256 || null,
        protocol,
        cipher: cipher.name ? { name: cipher.name, version: cipher.version || null } : null,
        authorized,
        authorizationError,
      });
    });

    tlsSocket.once("error", (err) => {
      clearTimeout(timer);
      tlsSocket.destroy();
      reject(err);
    });
  });
}

export async function runReconHttpTls(args = {}, options = {}) {
  let targetUrlStr = typeof args.url === "string" ? args.url.trim() : "";
  if (!targetUrlStr) {
    const host = String(args.host || "").trim();
    if (!host) throw new Error("url or host is required.");
    const port = args.port ? Number(args.port) : 443;
    const scheme = port === 80 ? "http" : "https";
    const reqPath = typeof args.path === "string" && args.path.startsWith("/") ? args.path : `/${args.path || ""}`;
    targetUrlStr = `${scheme}://${host}${port === 443 || port === 80 ? "" : `:${port}`}${reqPath}`;
  }

  let initialUrl;
  try {
    initialUrl = new URL(targetUrlStr);
  } catch {
    throw new Error(`Invalid URL: "${targetUrlStr}"`);
  }
  if (initialUrl.protocol !== "http:" && initialUrl.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }

  const maxRedirects = Math.max(0, Math.min(MAX_REDIRECTS_CAP, Number(args.max_redirects ?? 5)));
  const timeoutMs = Math.max(500, Math.min(30000, Number(args.timeout_ms ?? 10000)));

  return gateAndAudit("recon_http_tls", initialUrl.hostname, options, async () => {
    const redirectChain = [];
    let currentUrl = initialUrl;
    let finalResp = null;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const resp = await proxyFetch(
        currentUrl.toString(),
        {
          method: "GET",
          redirect: "manual",
          headers: { "User-Agent": "kali-mcp/1.0" },
        },
        { ...options, timeoutMs }
      );
      const location = resp.headers.get("location");
      redirectChain.push({
        url: currentUrl.toString(),
        status: resp.status,
        ...(location ? { location } : {}),
      });
      finalResp = resp;

      if (resp.status >= 300 && resp.status < 400 && location && hop < maxRedirects) {
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.hostname.toLowerCase() !== currentUrl.hostname.toLowerCase()) {
          // Enforce scope on cross-host redirects as well (fail closed).
          await enforceScope(nextUrl.hostname, options);
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    const headers = {};
    if (finalResp) {
      for (const [k, v] of finalResp.headers.entries()) {
        headers[k.toLowerCase()] = v;
      }
    }
    const securityHeaders = {};
    for (const name of SECURITY_HEADERS) {
      if (name in headers) {
        securityHeaders[name] = headers[name];
      }
    }

    let tlsInfo = null;
    let tlsError = null;
    if (currentUrl.protocol === "https:") {
      const tlsPort = Number(currentUrl.port || 443);
      try {
        tlsInfo = await inspectTlsCertificate(currentUrl.hostname, tlsPort, {
          timeoutMs,
          env: options.env,
        });
      } catch (err) {
        tlsError = err?.message || String(err);
      }
    }

    return {
      result: {
        initial_url: initialUrl.toString(),
        final_url: currentUrl.toString(),
        status: finalResp?.status ?? null,
        redirect_chain: redirectChain,
        headers,
        security_headers: securityHeaders,
        tls: tlsInfo,
        ...(tlsError ? { tls_error: tlsError } : {}),
      },
      summary: `HTTP ${finalResp?.status ?? "unknown"} (${redirectChain.length} hop(s))${tlsInfo ? `, TLS ${tlsInfo.protocol || "ok"}` : ""}`,
    };
  });
}

async function probeSinglePort(host, port, { timeoutMs, grabBanner, maxBannerBytes, env }) {
  const startedAt = Date.now();
  let socket;
  try {
    socket = await connectTcp(host, port, { timeoutMs, env });
  } catch (err) {
    return {
      port,
      state: err?.code === "ECONNREFUSED" ? "closed" : "filtered_or_error",
      error: err?.code || err?.message || String(err),
      latency_ms: Date.now() - startedAt,
    };
  }

  const latencyMs = Date.now() - startedAt;
  if (!grabBanner) {
    socket.destroy();
    return { port, state: "open", latency_ms: latencyMs };
  }

  const banner = await new Promise((resolve) => {
    let chunks = [];
    let total = 0;
    const bannerTimeout = Math.min(timeoutMs, 1500);
    const timer = setTimeout(() => {
      cleanup();
      resolve(chunks.length > 0 ? sanitizeBanner(Buffer.concat(chunks)) : "");
    }, bannerTimeout);

    const onData = (chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= maxBannerBytes) {
        cleanup();
        resolve(sanitizeBanner(Buffer.concat(chunks).subarray(0, maxBannerBytes)));
      }
    };
    const onDone = () => {
      cleanup();
      resolve(chunks.length > 0 ? sanitizeBanner(Buffer.concat(chunks).subarray(0, maxBannerBytes)) : "");
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("end", onDone);
      socket.off("close", onDone);
      socket.off("error", onDone);
      socket.destroy();
    };

    socket.on("data", onData);
    socket.once("end", onDone);
    socket.once("close", onDone);
    socket.once("error", onDone);
  });

  return {
    port,
    state: "open",
    latency_ms: latencyMs,
    ...(banner ? { banner } : {}),
  };
}

export async function runReconPortBanner(args = {}, options = {}) {
  const host = String(args.host || "").trim();
  if (!host) throw new Error("host is required.");

  if (!Array.isArray(args.ports) || args.ports.length === 0) {
    throw new Error("ports must be a non-empty array of TCP port numbers (1-65535).");
  }
  const uniquePorts = [];
  const seen = new Set();
  for (const p of args.ports) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      throw new Error(`Invalid port number: ${String(p)}`);
    }
    if (!seen.has(n)) {
      seen.add(n);
      uniquePorts.push(n);
    }
  }
  if (uniquePorts.length > MAX_PORTS_PER_CALL) {
    throw new Error(`Too many ports requested (${uniquePorts.length}). Maximum is ${MAX_PORTS_PER_CALL} ports per call.`);
  }

  const timeoutMs = Math.max(200, Math.min(15000, Number(args.timeout_ms ?? 2000)));
  const grabBanner = args.grab_banner !== false;
  const maxBannerBytes = Math.max(32, Math.min(4096, Number(args.max_banner_bytes ?? 512)));

  return gateAndAudit("recon_port_banner", host, options, async (gate) => {
    const results = new Array(uniquePorts.length);
    const concurrency = Math.min(8, uniquePorts.length);
    let cursor = 0;

    async function worker() {
      while (cursor < uniquePorts.length) {
        const idx = cursor;
        cursor += 1;
        results[idx] = await probeSinglePort(gate.domain, uniquePorts[idx], {
          timeoutMs,
          grabBanner,
          maxBannerBytes,
          env: options.env,
        });
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const openPorts = results.filter((r) => r.state === "open").map((r) => r.port);

    return {
      result: {
        host: gate.domain,
        ports_checked: uniquePorts.length,
        open_ports: openPorts,
        results,
      },
      summary: `Probed ${uniquePorts.length} port(s); open: ${openPorts.length > 0 ? openPorts.join(",") : "none"}`,
    };
  });
}

const VALID_ST_QUERY_TYPES = new Set(["domain_info", "subdomains", "dns_history", "associated_domains"]);
const VALID_ST_RECORD_TYPES = new Set(["a", "aaaa", "mx", "ns", "soa", "txt"]);

export function buildSecurityTrailsUrl(domain, queryType, recordType = "a", page = 1) {
  const encoded = encodeURIComponent(domain);
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  switch (queryType) {
    case "domain_info":
      return `https://api.securitytrails.com/v1/domain/${encoded}`;
    case "subdomains":
      return `https://api.securitytrails.com/v1/domain/${encoded}/subdomains?children_only=false`;
    case "dns_history": {
      const rt = String(recordType || "a").trim().toLowerCase();
      if (!VALID_ST_RECORD_TYPES.has(rt)) {
        throw new Error(`Invalid record_type "${recordType}". Must be one of: a, aaaa, mx, ns, soa, txt.`);
      }
      return `https://api.securitytrails.com/v1/history/${encoded}/dns/${encodeURIComponent(rt)}?page=${safePage}`;
    }
    case "associated_domains":
      return `https://api.securitytrails.com/v1/domain/${encoded}/associated?page=${safePage}`;
    default:
      throw new Error(
        `Invalid query_type "${queryType}". Must be one of: domain_info, subdomains, dns_history, associated_domains.`
      );
  }
}

export async function runSecurityTrailsQuery(args = {}, options = {}) {
  const domain = String(args.domain || "").trim();
  const queryType = String(args.query_type || "").trim().toLowerCase();
  if (!domain) throw new Error("domain is required.");
  if (!VALID_ST_QUERY_TYPES.has(queryType)) {
    throw new Error(
      `Invalid query_type "${queryType}". Must be one of: domain_info, subdomains, dns_history, associated_domains.`
    );
  }

  return gateAndAudit("securitytrails_query", domain, options, async (gate) => {
    const env = options.env || process.env;
    const apiKey = String(env.SECURITYTRAILS_API_KEY || "").trim();
    if (!apiKey) {
      throw new Error("SECURITYTRAILS_API_KEY environment variable is required.");
    }

    const url = buildSecurityTrailsUrl(gate.domain, queryType, args.record_type || "a", args.page || 1);
    const resp = await proxyFetch(
      url,
      {
        method: "GET",
        headers: {
          APIKEY: apiKey,
          Accept: "application/json",
        },
      },
      options
    );
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => "");
      throw new Error(`SecurityTrails API returned HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
    }
    const data = await resp.json();

    return {
      result: {
        domain: gate.domain,
        query_type: queryType,
        url,
        data,
      },
      summary: `SecurityTrails ${queryType} query succeeded`,
    };
  });
}
