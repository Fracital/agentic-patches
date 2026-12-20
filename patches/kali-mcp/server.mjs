#!/usr/bin/env node
/**
 * kali-mcp: authorized security-assessment MCP server (JSON-RPC 2.0 over stdio).
 * Enforces proxygate scope authorization before any remote network tool runs
 * and records every tool invocation to an append-only JSONL audit log.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { appendAuditRecord, getDefaultAuditLogPath, readAuditRecords } from "./audit.mjs";
import { proxyFetch } from "./net.mjs";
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
import {
  buildVerdict,
  detectChallengeGate,
  inspectScriptContent,
  parsePage,
  scoreSite,
  summarizeVerdict,
} from "./site_auditor.mjs";
import { WASM_PROXY_MARKERS, inspectWasm } from "./wasm_inspect.mjs";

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

const HOLT_FILTER_API_URL = "https://fracit.al/_holt/api/filter/check";
const THRESHOLD_PRESETS = {
  strict: 47,
  balanced: 60,
  lenient: 75,
};
const MAX_LOCAL_SCRIPTS = 15;
const MAX_LOCAL_WASM = 8;
const WASM_MAGIC = Buffer.from([0x00, 0x61, 0x73, 0x6d]);

// Keeps captured session cookies per origin so resume=true continues on post-challenge state.
const challengeSessionStore = new Map();

function resolveThreshold(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return { preset: "strict", value: THRESHOLD_PRESETS.strict };
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { preset: "custom", value: raw };
  }
  const key = String(raw).trim().toLowerCase();
  if (key in THRESHOLD_PRESETS) {
    return { preset: key, value: THRESHOLD_PRESETS[key] };
  }
  throw new Error(`Invalid threshold "${raw}". Must be one of: strict (47), balanced (60), lenient (75).`);
}

function parseHttpUrl(rawUrl, fieldName = "url") {
  const str = String(rawUrl || "").trim();
  if (!str) throw new Error(`${fieldName} is required.`);
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    throw new Error(`Invalid ${fieldName}: "${str}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http:// and https:// URLs are supported for ${fieldName}.`);
  }
  return parsed;
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.entries === "function") {
    for (const [k, v] of headers.entries()) {
      out[k.toLowerCase()] = v;
    }
    return out;
  }
  if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined && v !== null) {
        out[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
      }
    }
  }
  return out;
}

function extractSetCookies(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === "function") {
    try {
      const list = headers.getSetCookie();
      if (Array.isArray(list)) return list;
    } catch {}
  }
  const single = typeof headers.get === "function" ? headers.get("set-cookie") : headers["set-cookie"];
  if (!single) return [];
  return Array.isArray(single) ? single : [String(single)];
}

function mergeCookieHeader(existingCookie, setCookieList) {
  const jar = new Map();
  if (existingCookie) {
    for (const part of String(existingCookie).split(";")) {
      const idx = part.indexOf("=");
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (name) jar.set(name, val);
      }
    }
  }
  for (const raw of setCookieList) {
    const first = String(raw).split(";")[0];
    const idx = first.indexOf("=");
    if (idx > 0) {
      const name = first.slice(0, idx).trim();
      const val = first.slice(idx + 1).trim();
      if (name) jar.set(name, val);
    }
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function scanProxyMarkers(text) {
  if (!text || !Array.isArray(WASM_PROXY_MARKERS) || WASM_PROXY_MARKERS.length === 0) {
    return [];
  }
  const lower = String(text).toLowerCase();
  const matched = [];
  for (const marker of WASM_PROXY_MARKERS) {
    const needle = String(marker || "").trim();
    if (!needle) continue;
    if (lower.includes(needle.toLowerCase())) {
      matched.push(needle);
    }
  }
  return [...new Set(matched)];
}

function buildChallengeVerdict(gateInfo, targetUrl, httpStatus, latencyMs, sizeBytes, thresholdValue, hasSessionCookies) {
  const kind = gateInfo.kind || "unknown";
  const challengeUrl = gateInfo.challengeUrl || targetUrl.toString();
  const detail = gateInfo.detail || "Target is behind a challenge gate.";
  const resumeHeaders = gateInfo.resumeHeaders && typeof gateInfo.resumeHeaders === "object" ? gateInfo.resumeHeaders : {};
  const summary = `Challenge gate detected (${kind}): ${detail}`;
  return {
    verdict: "CHALLENGE_GATED",
    gated: true,
    summary,
    threshold: thresholdValue,
    liveConfidence: 0,
    tier1: false,
    proxy: null,
    game: { score: 0 },
    trace: [],
    detectors: [],
    challenge: {
      kind,
      challengeUrl,
      detail,
      resumable: gateInfo.resumable !== false,
      resumeHeaders,
      hasSessionCookies,
    },
    page: {
      title: "",
      hostAfterRedirects: targetUrl.hostname,
      sizeBytes,
      latencyMs,
      httpStatus,
      parsed: { scripts: [], frames: [], wasm: [], links: [] },
    },
    deobfuscationFindings: [],
    wasmFindings: [],
    reasons: [
      `Challenge gate (${kind}): ${detail}`,
      `challengeUrl: ${challengeUrl}`,
      `resumeHeaders: ${JSON.stringify(resumeHeaders)}`,
      "Complete the challenge in the visible browser and re-run audit_site_holt with resume: true.",
    ],
    remediation: [
      "Solve the challenge gate manually in the visible browser, then re-run with resume: true.",
    ],
  };
}

function buildUpstreamErrorVerdict(sourceLabel, targetUrl, httpStatus, latencyMs, sizeBytes, thresholdValue, bodySnippet) {
  const summary = `${sourceLabel} returned HTTP ${httpStatus} for ${targetUrl.hostname}`;
  return {
    verdict: "ERROR",
    summary,
    threshold: thresholdValue,
    liveConfidence: 0,
    tier1: false,
    proxy: null,
    game: { score: 0 },
    trace: [],
    detectors: [],
    page: {
      title: "",
      hostAfterRedirects: targetUrl.hostname,
      sizeBytes,
      latencyMs,
      httpStatus,
      parsed: { scripts: [], frames: [], wasm: [], links: [] },
    },
    deobfuscationFindings: [],
    wasmFindings: [],
    reasons: [
      summary,
      ...(bodySnippet ? [`Upstream response snippet: ${bodySnippet}`] : []),
    ],
    remediation: [
      "Verify target reachability and upstream service health before re-running the audit.",
    ],
  };
}

async function readResponseBuffer(resp) {
  if (typeof resp.arrayBuffer === "function") {
    return Buffer.from(await resp.arrayBuffer());
  }
  if (typeof resp.text === "function") {
    return Buffer.from(await resp.text(), "utf8");
  }
  return Buffer.alloc(0);
}

async function gateAndAuditSiteTool(toolName, rawTarget, options, fn) {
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
    const { result, summary, outcome = "ok" } = await fn(gate);
    appendAuditRecord(
      {
        tool: toolName,
        target: gate.domain,
        authorized: true,
        grant_id: gate.grant_id ?? null,
        approver_email: gate.approver_email ?? null,
        outcome,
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

export async function runAuditSiteHolt(args = {}, options = {}) {
  const targetUrl = parseHttpUrl(args.url, "url");
  const { preset: thresholdPreset, value: thresholdValue } = resolveThreshold(args.threshold);
  const mode = String(args.mode || "holt").trim().toLowerCase();
  if (mode !== "holt" && mode !== "local") {
    throw new Error(`Invalid mode "${args.mode}". Must be "holt" or "local".`);
  }
  const nocache = Boolean(args.nocache);
  const resume = Boolean(args.resume);
  const sessions = options.challengeSessions instanceof Map ? options.challengeSessions : challengeSessionStore;
  const sessionKey = targetUrl.origin;

  return gateAndAuditSiteTool("audit_site_holt", targetUrl.hostname, options, async () => {
    const existingSession = resume ? sessions.get(sessionKey) || null : null;
    const baseHeaders = {
      "User-Agent": "kali-mcp/1.0",
    };
    if (existingSession?.resumeHeaders && typeof existingSession.resumeHeaders === "object") {
      Object.assign(baseHeaders, existingSession.resumeHeaders);
    }
    if (existingSession?.cookies) {
      baseHeaders.Cookie = existingSession.cookies;
    }

    const startedAt = Date.now();

    if (mode === "holt") {
      const resp = await proxyFetch(
        HOLT_FILTER_API_URL,
        {
          method: "POST",
          headers: {
            ...baseHeaders,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            url: targetUrl.toString(),
            vendor: "all",
            nocache,
            showms: true,
            expanded: true,
            format: "json",
          }),
        },
        options
      );
      const latencyMs = Date.now() - startedAt;
      const rawText = typeof resp.text === "function" ? await resp.text() : "";
      const sizeBytes = Buffer.byteLength(rawText, "utf8");
      const respHeaders = headersToObject(resp.headers);
      const mergedCookies = mergeCookieHeader(existingSession?.cookies || "", extractSetCookies(resp.headers));

      const gateInfo = detectChallengeGate({
        status: resp.status,
        headers: respHeaders,
        body: rawText,
        url: resp.url || targetUrl.toString(),
      });
      if (gateInfo?.gated) {
        sessions.set(sessionKey, {
          url: targetUrl.toString(),
          kind: gateInfo.kind || "unknown",
          challengeUrl: gateInfo.challengeUrl || targetUrl.toString(),
          cookies: mergedCookies,
          resumeHeaders: gateInfo.resumeHeaders || {},
          capturedAt: new Date().toISOString(),
        });
        const verdict = buildChallengeVerdict(
          gateInfo,
          targetUrl,
          resp.status,
          latencyMs,
          sizeBytes,
          thresholdValue,
          Boolean(mergedCookies)
        );
        return {
          result: { ...verdict, mode, thresholdPreset, resumed: resume },
          outcome: "challenge_gated",
          summary: verdict.summary,
        };
      }

      if (!resp.ok) {
        const verdict = buildUpstreamErrorVerdict(
          "Holt API",
          targetUrl,
          resp.status,
          latencyMs,
          sizeBytes,
          thresholdValue,
          rawText.slice(0, 200)
        );
        return {
          result: { ...verdict, mode, thresholdPreset, resumed: resume },
          outcome: "upstream_error",
          summary: verdict.summary,
        };
      }

      let holtData = {};
      try {
        holtData = rawText ? JSON.parse(rawText) : {};
      } catch {
        holtData = { raw: rawText };
      }

      const scored = scoreSite({
        url: targetUrl.toString(),
        holt: holtData,
        threshold: thresholdValue,
        html: typeof holtData?.html === "string" ? holtData.html : "",
        text: typeof holtData?.text === "string" ? holtData.text : "",
        headers: holtData?.headers || respHeaders,
      });

      const verdict = buildVerdict({
        page: {
          title: typeof holtData?.title === "string" ? holtData.title : "",
          hostAfterRedirects: targetUrl.hostname,
          sizeBytes,
          latencyMs,
          httpStatus: resp.status,
          parsed: { scripts: [], frames: [], wasm: [], links: [] },
        },
        scripts: [],
        wasm: [],
        threshold: thresholdValue,
        scoreResult: scored,
        holt: holtData,
      });

      if (!verdict.summary) {
        verdict.summary = summarizeVerdict(verdict);
      }

      if (resume && sessions.has(sessionKey)) {
        sessions.delete(sessionKey);
      }

      return {
        result: {
          ...verdict,
          mode,
          thresholdPreset,
          resumed: resume,
          holt: holtData,
          scoreResult: scored,
        },
        summary: verdict.summary || `${verdict.verdict} (${thresholdPreset}=${thresholdValue})`,
      };
    }

    // Local mode: fetch page directly, parse HTML, inspect inline/external scripts and WASM.
    const resp = await proxyFetch(
      targetUrl.toString(),
      {
        method: "GET",
        headers: {
          ...baseHeaders,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      },
      options
    );
    const latencyMs = Date.now() - startedAt;
    const rawText = typeof resp.text === "function" ? await resp.text() : "";
    const sizeBytes = Buffer.byteLength(rawText, "utf8");
    const respHeaders = headersToObject(resp.headers);
    const mergedCookies = mergeCookieHeader(existingSession?.cookies || "", extractSetCookies(resp.headers));

    const gateInfo = detectChallengeGate({
      status: resp.status,
      headers: respHeaders,
      body: rawText,
      url: resp.url || targetUrl.toString(),
    });
    if (gateInfo?.gated) {
      sessions.set(sessionKey, {
        url: targetUrl.toString(),
        kind: gateInfo.kind || "unknown",
        challengeUrl: gateInfo.challengeUrl || targetUrl.toString(),
        cookies: mergedCookies,
        resumeHeaders: gateInfo.resumeHeaders || {},
        capturedAt: new Date().toISOString(),
      });
      const verdict = buildChallengeVerdict(
        gateInfo,
        targetUrl,
        resp.status,
        latencyMs,
        sizeBytes,
        thresholdValue,
        Boolean(mergedCookies)
      );
      return {
        result: { ...verdict, mode, thresholdPreset, resumed: resume },
        outcome: "challenge_gated",
        summary: verdict.summary,
      };
    }

    if (!resp.ok) {
      const verdict = buildUpstreamErrorVerdict(
        "Target origin",
        targetUrl,
        resp.status,
        latencyMs,
        sizeBytes,
        thresholdValue,
        rawText.slice(0, 200)
      );
      return {
        result: { ...verdict, mode, thresholdPreset, resumed: resume },
        outcome: "upstream_error",
        summary: verdict.summary,
      };
    }

    let finalUrl = targetUrl;
    if (resp.url) {
      try {
        finalUrl = new URL(resp.url);
      } catch {}
    }

    const parsed = parsePage(rawText);
    const scriptResults = [];
    const wasmResults = [];
    const wasmUrls = new Set();

    for (let i = 0; i < (parsed.inlineScripts || []).length; i += 1) {
      const src = parsed.inlineScripts[i];
      if (!src) continue;
      const inspection = inspectScriptContent(src, { sourceType: "inline", index: i });
      scriptResults.push({
        sourceType: "inline",
        index: i,
        ...inspection,
        markers: scanProxyMarkers(`${src}\n${inspection?.deobfuscated || ""}`),
      });
    }

    const subHeaders = { ...baseHeaders };
    if (mergedCookies) subHeaders.Cookie = mergedCookies;

    const scriptSrcs = Array.isArray(parsed.scriptSrcs) ? parsed.scriptSrcs.slice(0, MAX_LOCAL_SCRIPTS) : [];
    for (const rawSrc of scriptSrcs) {
      let resolved;
      try {
        resolved = new URL(rawSrc, finalUrl);
      } catch {
        continue;
      }
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      // Never fetch cross-host subresources without verifying scope authorization first.
      if (resolved.hostname.toLowerCase() !== finalUrl.hostname.toLowerCase()) {
        try {
          await enforceScope(resolved.hostname, options);
        } catch {
          continue;
        }
      }
      if (/\.wasm(\?|$)/i.test(resolved.pathname)) {
        wasmUrls.add(resolved.toString());
        continue;
      }
      try {
        const subResp = await proxyFetch(resolved.toString(), { method: "GET", headers: subHeaders }, options);
        if (!subResp.ok) continue;
        const ct = String(headersToObject(subResp.headers)["content-type"] || "").toLowerCase();
        if (ct.includes("application/wasm")) {
          const buf = await readResponseBuffer(subResp);
          wasmResults.push({ url: resolved.toString(), ...inspectWasm(buf) });
        } else {
          const body = typeof subResp.text === "function" ? await subResp.text() : "";
          const inspection = inspectScriptContent(body, { sourceType: "external", url: resolved.toString() });
          scriptResults.push({
            sourceType: "external",
            url: resolved.toString(),
            ...inspection,
            markers: scanProxyMarkers(`${body}\n${inspection?.deobfuscated || ""}`),
          });
        }
      } catch {
        // Skip unreachable subresources so the primary page audit still completes.
      }
    }

    for (const href of parsed.linkHrefs || []) {
      try {
        const resolved = new URL(href, finalUrl);
        if ((resolved.protocol === "http:" || resolved.protocol === "https:") && /\.wasm(\?|$)/i.test(resolved.pathname)) {
          wasmUrls.add(resolved.toString());
        }
      } catch {}
    }

    let wasmFetched = 0;
    for (const wasmUrlStr of wasmUrls) {
      if (wasmFetched >= MAX_LOCAL_WASM) break;
      wasmFetched += 1;
      let resolved;
      try {
        resolved = new URL(wasmUrlStr);
      } catch {
        continue;
      }
      if (resolved.hostname.toLowerCase() !== finalUrl.hostname.toLowerCase()) {
        try {
          await enforceScope(resolved.hostname, options);
        } catch {
          continue;
        }
      }
      try {
        const wasmResp = await proxyFetch(resolved.toString(), { method: "GET", headers: subHeaders }, options);
        if (!wasmResp.ok) continue;
        const buf = await readResponseBuffer(wasmResp);
        wasmResults.push({ url: resolved.toString(), ...inspectWasm(buf) });
      } catch {}
    }

    const pageInfo = {
      title: parsed.title || "",
      hostAfterRedirects: finalUrl.hostname,
      sizeBytes,
      latencyMs,
      httpStatus: resp.status,
      headers: respHeaders,
      html: rawText,
      visibleText: parsed.visibleText || "",
      parsed: {
        scripts: parsed.scriptSrcs || [],
        frames: parsed.iframeSrcs || [],
        wasm: [...wasmUrls],
        links: parsed.linkHrefs || [],
      },
    };

    const verdict = buildVerdict({
      page: pageInfo,
      scripts: scriptResults,
      wasm: wasmResults,
      threshold: thresholdValue,
    });
    if (!verdict.summary) {
      verdict.summary = summarizeVerdict(verdict);
    }

    if (resume && sessions.has(sessionKey)) {
      sessions.delete(sessionKey);
    }

    return {
      result: {
        ...verdict,
        mode,
        thresholdPreset,
        resumed: resume,
      },
      summary: verdict.summary || `${verdict.verdict} (${thresholdPreset}=${thresholdValue})`,
    };
  });
}

export async function runAuditScriptInspect(args = {}, options = {}) {
  const hasSource = typeof args.source === "string";
  const hasPath = typeof args.path === "string" && args.path.trim().length > 0;
  const hasUrl = typeof args.url === "string" && args.url.trim().length > 0;

  if (!hasSource && !hasPath && !hasUrl) {
    throw new Error("One of source, path, or url is required.");
  }

  // Offline path: source or local file path never touches the network or proxygate.
  if (hasSource || hasPath) {
    let targetLabel = "inline-source";
    let scriptText = "";
    let wasmReport = null;

    if (hasSource) {
      scriptText = args.source;
    } else {
      const resolvedPath = path.resolve(args.path.trim());
      targetLabel = resolvedPath;
      const buf = fs.readFileSync(resolvedPath);
      const looksLikeWasm =
        (buf.length >= 4 && buf.subarray(0, 4).equals(WASM_MAGIC)) || /\.wasm$/i.test(resolvedPath);
      if (looksLikeWasm) {
        wasmReport = inspectWasm(buf);
      } else {
        scriptText = buf.toString("utf8");
      }
    }

    const inspection = wasmReport
      ? { deobfuscated: "", findings: [], obfuscationScore: 0, packer: null, entropy: 0 }
      : inspectScriptContent(scriptText, hasPath ? { path: targetLabel } : { sourceType: "inline" });
    const markers = wasmReport
      ? wasmReport.markers || []
      : scanProxyMarkers(`${scriptText}\n${inspection?.deobfuscated || ""}`);
    const findingCount = (inspection.findings?.length || 0) + markers.length + (wasmReport?.markers?.length || 0);
    const summary = wasmReport
      ? `Inspected WASM ${targetLabel}: valid=${wasmReport.valid}, markers=${(wasmReport.markers || []).length}`
      : `Inspected script (${targetLabel}): ${inspection.findings?.length || 0} finding(s), ${markers.length} marker(s), obfuscationScore=${inspection.obfuscationScore ?? 0}`;

    appendAuditRecord(
      {
        tool: "audit_script_inspect",
        target: targetLabel,
        authorized: true,
        grant_id: null,
        approver_email: null,
        outcome: "ok",
        summary,
      },
      options
    );

    return {
      sourceType: hasSource ? "source" : "path",
      target: targetLabel,
      ...inspection,
      markers,
      ...(wasmReport ? { wasm: wasmReport } : {}),
      findingCount,
    };
  }

  // Remote URL path: enforce scope gate before any network fetch.
  const targetUrl = parseHttpUrl(args.url, "url");
  return gateAndAuditSiteTool("audit_script_inspect", targetUrl.hostname, options, async () => {
    const resp = await proxyFetch(
      targetUrl.toString(),
      {
        method: "GET",
        headers: { "User-Agent": "kali-mcp/1.0" },
      },
      options
    );
    const respHeaders = headersToObject(resp.headers);
    const rawBuf = await readResponseBuffer(resp);
    const isWasm =
      (rawBuf.length >= 4 && rawBuf.subarray(0, 4).equals(WASM_MAGIC)) ||
      String(respHeaders["content-type"] || "").toLowerCase().includes("application/wasm") ||
      /\.wasm(\?|$)/i.test(targetUrl.pathname);

    if (!isWasm) {
      const rawText = rawBuf.toString("utf8");
      const gateInfo = detectChallengeGate({
        status: resp.status,
        headers: respHeaders,
        body: rawText,
        url: resp.url || targetUrl.toString(),
      });
      if (gateInfo?.gated) {
        return {
          result: {
            sourceType: "url",
            target: targetUrl.toString(),
            httpStatus: resp.status,
            gated: true,
            challenge: gateInfo,
            findings: [],
            markers: [],
          },
          outcome: "challenge_gated",
          summary: `Challenge gate (${gateInfo.kind || "unknown"}) on ${targetUrl.hostname}`,
        };
      }
      if (!resp.ok) {
        return {
          result: {
            sourceType: "url",
            target: targetUrl.toString(),
            httpStatus: resp.status,
            findings: [],
            markers: [],
            error: `Upstream returned HTTP ${resp.status}`,
          },
          outcome: "upstream_error",
          summary: `HTTP ${resp.status} fetching ${targetUrl.toString()}`,
        };
      }

      const inspection = inspectScriptContent(rawText, { url: targetUrl.toString() });
      const markers = scanProxyMarkers(`${rawText}\n${inspection?.deobfuscated || ""}`);
      return {
        result: {
          sourceType: "url",
          target: targetUrl.toString(),
          httpStatus: resp.status,
          ...inspection,
          markers,
        },
        summary: `Inspected ${targetUrl.hostname}: ${inspection.findings?.length || 0} finding(s), ${markers.length} marker(s)`,
      };
    }

    if (!resp.ok) {
      return {
        result: {
          sourceType: "url",
          target: targetUrl.toString(),
          httpStatus: resp.status,
          findings: [],
          markers: [],
          error: `Upstream returned HTTP ${resp.status}`,
        },
        outcome: "upstream_error",
        summary: `HTTP ${resp.status} fetching ${targetUrl.toString()}`,
      };
    }

    const wasmReport = inspectWasm(rawBuf);
    return {
      result: {
        sourceType: "url",
        target: targetUrl.toString(),
        httpStatus: resp.status,
        deobfuscated: "",
        findings: [],
        obfuscationScore: 0,
        packer: null,
        entropy: 0,
        markers: wasmReport.markers || [],
        wasm: wasmReport,
      },
      summary: `Inspected WASM ${targetUrl.hostname}: valid=${wasmReport.valid}, markers=${(wasmReport.markers || []).length}`,
    };
  });
}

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
  {
    name: "audit_site_holt",
    description:
      "Audit an authorized site for proxy and transport fingerprints using the Lightspeed-style T1/T2 rubric. Enforces scope gate first.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description: "Authorized http:// or https:// target URL to audit.",
        },
        threshold: {
          type: "string",
          enum: ["strict", "balanced", "lenient"],
          description: "Blocking threshold preset: strict (47), balanced (60), or lenient (75). Defaults to strict.",
        },
        nocache: {
          type: "boolean",
          description: "When true, bypass Holt API cache (default false).",
        },
        mode: {
          type: "string",
          enum: ["holt", "local"],
          description: 'Audit mode: "holt" queries the Holt filter API (default), "local" fetches page, scripts, and WASM directly.',
        },
        resume: {
          type: "boolean",
          description: "When true, continue an audit from a captured challenge session using stored cookies and resume headers.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "audit_script_inspect",
    description:
      "Statically inspect a script for obfuscation and proxy transport markers with zero network access when given source or path (enforces scope gate first when given url).",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "Raw JavaScript source text to inspect offline with zero network access.",
        },
        url: {
          type: "string",
          description: "Authorized remote script or WASM URL to fetch and inspect (enforces scope gate first).",
        },
        path: {
          type: "string",
          description: "Local script or WASM file path to inspect offline with zero network access.",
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

    case "audit_site_holt":
      return runAuditSiteHolt(args, options);

    case "audit_script_inspect":
      return runAuditScriptInspect(args, options);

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
