// Pure, network-free Site Auditor core implementing a Lightspeed-style T1/T2
// proxy and obfuscation rubric, HTML parser, script deobfuscator, and challenge
// gate detector. Does not open sockets or import net.mjs/scope.mjs.

import { WASM_PROXY_MARKERS } from "./wasm_inspect.mjs";

export const AUDIT_THRESHOLDS = Object.freeze({
  strict: 47,
  balanced: 60,
  lenient: 75,
});

const T1_DIRECT_SIGNATURES = Object.freeze([
  { label: "uv$config", pattern: /\b(?:__)?uv\$config\b/i },
  { label: "$scramjet", pattern: /(?:\$|__)scramjet(?:\$config|Worker|\.worker\.js)?/i },
  { label: "__dynamic", pattern: /\b__dynamic(?:\$config)?\b/i },
  { label: "uv.bundle.js", pattern: /\buv\.(?:bundle|handler|client|sw)\.js\b/i },
  { label: "scramjet.worker.js", pattern: /\bscramjet\.(?:worker|controller|codecs)\.js\b/i },
  { label: "dynamic.sw.js", pattern: /\bdynamic\.(?:sw|handler|worker)\.js\b/i },
  { label: "rammerhead", pattern: /\brammerhead(?:-session|\/|proxy)\b/i },
  { label: "holy unblocker", pattern: /\bholy\s+unblocker\b/i },
  { label: "ultraviolet proxy", pattern: /\bultraviolet\b[\s\S]{0,60}\b(?:proxy|unblock|service\s*worker|bare)\b/i },
  { label: "croxyproxy", pattern: /\bcroxyproxy\b/i },
  { label: "womginx", pattern: /\bwomginx\b/i },
  { label: "alloy proxy", pattern: /\balloy\s+proxy\b/i },
  { label: "corrosion proxy", pattern: /\bcorrosion\s+proxy\b/i },
]);

const T2_HIGH_SIGNAL_MARKERS = Object.freeze([
  "xor.encode",
  "bare-mux",
  "epoxy",
  "libcurl",
  "wisp",
  "rewriteUrl",
  "uv-loopback",
  "node-mux",
  "socks5",
  "http-proxy",
  "mitm",
  "tls-fingerprint",
]);

const T2_GENERIC_MARKERS = Object.freeze([
  "serviceWorker.register",
  "codec",
  "curl",
]);

const T2_ALL_VARIABLE_MARKERS = Object.freeze(
  Array.from(
    new Set([
      ...T2_HIGH_SIGNAL_MARKERS,
      ...T2_GENERIC_MARKERS,
      ...WASM_PROXY_MARKERS,
    ])
  )
);

const BASIC_PROXY_KEYWORDS = Object.freeze([
  { label: "web proxy", pattern: /\bweb\s+proxy\b/i, weight: 8 },
  { label: "unblocker", pattern: /\bunblock(?:er|ed\s+proxy)?\b/i, weight: 7 },
  { label: "bypass filter", pattern: /\bbypass\s+(?:school\s+|web\s+)?filter/i, weight: 10 },
  { label: "school proxy", pattern: /\bschool\s+proxy\b/i, weight: 10 },
  { label: "tab cloak", pattern: /\btab\s+cloak(?:ing|er)?\b/i, weight: 8 },
  { label: "panic key", pattern: /\bpanic\s+key\b/i, weight: 6 },
  { label: "about:blank cloak", pattern: /\babout:blank\b[\s\S]{0,40}\bcloak/i, weight: 8 },
  { label: "surf freely", pattern: /\bsurf\s+(?:the\s+web\s+)?freely\b/i, weight: 6 },
  { label: "anonymous browsing", pattern: /\banonymous\s+browsing\b/i, weight: 5 },
]);

const GAME_SITE_KEYWORDS = Object.freeze([
  { label: "unblocked games", pattern: /\bunblocked\s+games?\b/i, weight: 6 },
  { label: "eaglercraft", pattern: /\beaglercraft\b/i, weight: 5 },
  { label: "html5 games", pattern: /\bhtml5\s+games?\b/i, weight: 4 },
  { label: "retro bowl", pattern: /\bretro\s+bowl\b/i, weight: 3 },
  { label: "1v1.lol", pattern: /\b1v1\.lol\b/i, weight: 3 },
  { label: "slope game", pattern: /\bslope\s+(?:game|unblocked)\b/i, weight: 3 },
  { label: "poki", pattern: /\bpoki\b/i, weight: 3 },
  { label: "crazygames", pattern: /\bcrazygames\b/i, weight: 3 },
  { label: "unityloader", pattern: /\bunityloader\b/i, weight: 3 },
  { label: "play online free", pattern: /\bplay\s+online\s+free\b/i, weight: 2 },
]);

const PACKER_REGEX =
  /\beval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[rd]\s*\)/i;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function resolveThreshold(threshold) {
  if (typeof threshold === "number" && Number.isFinite(threshold)) {
    return clamp(Math.round(threshold), 1, 100);
  }
  if (typeof threshold === "string") {
    const key = threshold.trim().toLowerCase();
    if (key in AUDIT_THRESHOLDS) {
      return AUDIT_THRESHOLDS[key];
    }
    const parsed = Number(key);
    if (Number.isFinite(parsed) && parsed > 0) {
      return clamp(Math.round(parsed), 1, 100);
    }
  }
  return AUDIT_THRESHOLDS.strict;
}

function shannonEntropy(str) {
  if (!str || str.length === 0) {
    return 0;
  }
  const counts = new Map();
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isMostlyPrintable(str) {
  if (!str || str.length === 0) {
    return false;
  }
  let printable = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if ((code >= 0x20 && code <= 0x7e) || code === 0x09 || code === 0x0a || code === 0x0d) {
      printable += 1;
    }
  }
  return printable / str.length >= 0.8;
}

function decodeHtmlEntities(text) {
  if (!text) return "";
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : "";
    });
}

function extractAttr(attrs, attrName) {
  const re = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`,
    "i"
  );
  const match = re.exec(attrs);
  if (!match) return null;
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

export function inspectScriptContent(source, opts = {}) {
  const raw = typeof source === "string" ? source : "";
  const entropyThreshold =
    typeof opts.entropyThreshold === "number" && Number.isFinite(opts.entropyThreshold)
      ? opts.entropyThreshold
      : 4.5;

  const findings = [];
  let deobfuscated = raw;

  // 1. Decode atob("...") base64 literals.
  let atobCount = 0;
  deobfuscated = deobfuscated.replace(
    /\batob\s*\(\s*(['"`])([A-Za-z0-9+/=\s]{4,})\1\s*\)/g,
    (full, _quote, b64) => {
      const cleaned = b64.replace(/\s+/g, "");
      if (cleaned.length < 4 || cleaned.length % 4 === 1) {
        return full;
      }
      try {
        const decoded = Buffer.from(cleaned, "base64").toString("utf8");
        if (decoded && isMostlyPrintable(decoded)) {
          atobCount += 1;
          if (atobCount <= 10) {
            findings.push({
              kind: "atob_base64",
              detail: "Decoded atob() base64 literal",
              evidence: decoded.slice(0, 120),
            });
          }
          return JSON.stringify(decoded);
        }
      } catch {
        // Leave malformed base64 untouched so the rest of the script still scans.
      }
      return full;
    }
  );

  // 2. Decode \xNN hex escapes.
  let hexEscapeCount = 0;
  const hexSamples = [];
  deobfuscated = deobfuscated.replace(/\\x([0-9a-fA-F]{2})/g, (full, hex) => {
    const code = parseInt(hex, 16);
    if ((code >= 0x20 && code <= 0x7e) || code === 0x09 || code === 0x0a || code === 0x0d) {
      hexEscapeCount += 1;
      const ch = String.fromCharCode(code);
      if (hexSamples.length < 40) {
        hexSamples.push(ch);
      }
      return ch;
    }
    return full;
  });
  if (hexEscapeCount > 0) {
    findings.push({
      kind: "hex_escape",
      detail: `Decoded ${hexEscapeCount} \\xNN hex escape(s)`,
      evidence: hexSamples.join("").slice(0, 120),
    });
  }

  // 3. Decode \uNNNN unicode escapes.
  let unicodeEscapeCount = 0;
  const unicodeSamples = [];
  deobfuscated = deobfuscated.replace(/\\u([0-9a-fA-F]{4})/g, (full, hex) => {
    const code = parseInt(hex, 16);
    if (code >= 0x20 && code <= 0xffef) {
      unicodeEscapeCount += 1;
      const ch = String.fromCharCode(code);
      if (unicodeSamples.length < 40) {
        unicodeSamples.push(ch);
      }
      return ch;
    }
    return full;
  });
  if (unicodeEscapeCount > 0) {
    findings.push({
      kind: "unicode_escape",
      detail: `Decoded ${unicodeEscapeCount} \\uNNNN unicode escape(s)`,
      evidence: unicodeSamples.join("").slice(0, 120),
    });
  }

  // 4. Decode String.fromCharCode(...) sequences.
  let fromCharCodeCount = 0;
  deobfuscated = deobfuscated.replace(
    /String\.fromCharCode\s*\(\s*([0-9a-fA-Fx,\s]+)\s*\)/g,
    (full, argList) => {
      const parts = argList
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) return full;
      const codes = [];
      for (const part of parts) {
        const val = /^0x/i.test(part) ? parseInt(part, 16) : Number(part);
        if (!Number.isInteger(val) || val < 0 || val > 0xffff) {
          return full;
        }
        codes.push(val);
      }
      const decoded = String.fromCharCode(...codes);
      fromCharCodeCount += 1;
      if (fromCharCodeCount <= 10) {
        findings.push({
          kind: "fromCharCode",
          detail: `Decoded String.fromCharCode() sequence (${codes.length} chars)`,
          evidence: decoded.slice(0, 120),
        });
      }
      return JSON.stringify(decoded);
    }
  );

  // 5. Detect Dean Edwards Packer and dynamic code evaluation.
  const packerMatch = PACKER_REGEX.exec(raw);
  const packer = Boolean(packerMatch);
  if (packer) {
    findings.push({
      kind: "packer",
      detail: "Detected eval(function(p,a,c,k,e,d)...) packer signature",
      evidence: packerMatch[0].slice(0, 120),
    });
  }

  const hasEval = /\beval\s*\(/.test(raw);
  if (hasEval && !packer) {
    findings.push({
      kind: "eval_usage",
      detail: "Dynamic eval() invocation detected",
      evidence: "eval(",
    });
  }

  const hasFunctionCtor = /\b(?:new\s+)?Function\s*\(/.test(raw);
  if (hasFunctionCtor) {
    findings.push({
      kind: "function_constructor",
      detail: "Dynamic Function() constructor detected",
      evidence: "Function(",
    });
  }

  // 6. High-entropy string literals (Shannon entropy over printable characters).
  const literalRegex = /(['"`])((?:\\.|(?!\1)[^\\\r\n]){16,4096})\1/g;
  let maxEntropy = 0;
  let highEntropyCount = 0;
  let litMatch;
  while ((litMatch = literalRegex.exec(raw)) !== null) {
    const literal = litMatch[2];
    const ent = shannonEntropy(literal);
    if (ent > maxEntropy) {
      maxEntropy = ent;
    }
    if (ent >= entropyThreshold) {
      highEntropyCount += 1;
      if (highEntropyCount <= 10) {
        findings.push({
          kind: "high_entropy_string",
          detail: `High-entropy string literal (${ent.toFixed(2)} bits/char >= ${entropyThreshold})`,
          evidence: literal.slice(0, 80),
        });
      }
    }
  }

  if (maxEntropy === 0 && raw.length > 0) {
    maxEntropy = shannonEntropy(raw.slice(0, 4096));
  }

  // 7. Measure _0x... hex identifier density.
  const allIdentifiers = raw.match(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g) || [];
  const hexIdentifiers = raw.match(/\b_0x[0-9a-fA-F]{2,}\b/g) || [];
  const hexDensity = allIdentifiers.length > 0 ? hexIdentifiers.length / allIdentifiers.length : 0;
  if (hexIdentifiers.length >= 3 || hexDensity >= 0.08) {
    findings.push({
      kind: "hex_identifiers",
      detail: `High _0x hex identifier density (${hexIdentifiers.length}/${allIdentifiers.length}, ${(hexDensity * 100).toFixed(1)}%)`,
      evidence: hexIdentifiers.slice(0, 6).join(", "),
    });
  }

  // Compute deterministic obfuscationScore (0 to 100).
  let obfuscationScore = 0;
  if (packer) obfuscationScore += 35;
  if (atobCount > 0) obfuscationScore += Math.min(25, 15 + (atobCount - 1) * 5);
  if (hexEscapeCount > 0) obfuscationScore += Math.min(20, 8 + Math.floor(hexEscapeCount / 3) * 3);
  if (unicodeEscapeCount > 0) {
    obfuscationScore += Math.min(20, 8 + Math.floor(unicodeEscapeCount / 3) * 3);
  }
  if (fromCharCodeCount > 0) obfuscationScore += Math.min(25, 15 + (fromCharCodeCount - 1) * 5);
  if (highEntropyCount > 0) obfuscationScore += Math.min(25, 15 + (highEntropyCount - 1) * 4);
  if (hexIdentifiers.length >= 3 || hexDensity >= 0.08) {
    obfuscationScore += Math.min(25, 12 + Math.round(hexDensity * 40));
  }
  if (hasEval && !packer) obfuscationScore += 10;
  if (hasFunctionCtor) obfuscationScore += 10;

  return {
    deobfuscated,
    findings,
    obfuscationScore: clamp(obfuscationScore, 0, 100),
    packer,
    entropy: Number(maxEntropy.toFixed(3)),
  };
}

export function parsePage(html) {
  const raw = typeof html === "string" ? html : "";

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim()
    : "";

  const metaTags = [];
  const metaRegex = /<meta\b([^>]*)>/gi;
  let match;
  while ((match = metaRegex.exec(raw)) !== null) {
    const attrs = match[1];
    const name =
      extractAttr(attrs, "name") ||
      extractAttr(attrs, "property") ||
      extractAttr(attrs, "http-equiv") ||
      "";
    const content = extractAttr(attrs, "content") || "";
    if (name || content) {
      metaTags.push({ name, content });
    }
  }

  const scriptSrcs = [];
  const inlineScripts = [];
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  while ((match = scriptRegex.exec(raw)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const src = extractAttr(attrs, "src");
    if (src) {
      scriptSrcs.push(src);
    } else if (body && body.trim()) {
      inlineScripts.push(body);
    }
  }

  const iframeSrcs = [];
  const iframeRegex = /<iframe\b([^>]*)>/gi;
  while ((match = iframeRegex.exec(raw)) !== null) {
    const src = extractAttr(match[1], "src");
    if (src !== null) {
      iframeSrcs.push(src);
    }
  }

  const linkHrefs = [];
  const linkRegex = /<(?:a|link)\b([^>]*)>/gi;
  while ((match = linkRegex.exec(raw)) !== null) {
    const href = extractAttr(match[1], "href");
    if (href) {
      linkHrefs.push(href);
    }
  }

  const visibleText = decodeHtmlEntities(
    raw
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();

  return {
    title,
    metaTags,
    scriptSrcs,
    inlineScripts,
    iframeSrcs,
    linkHrefs,
    visibleText,
  };
}

function normalizeParsedPage(input) {
  if (input && typeof input.html === "string" && !input.page) {
    return parsePage(input.html);
  }
  const src = input && input.page ? input.page : input || {};
  if (typeof src.html === "string" && !Array.isArray(src.inlineScripts) && !Array.isArray(src.scriptSrcs)) {
    return parsePage(src.html);
  }
  return {
    title: typeof src.title === "string" ? src.title : "",
    metaTags: Array.isArray(src.metaTags) ? src.metaTags : [],
    scriptSrcs: Array.isArray(src.scriptSrcs) ? src.scriptSrcs : [],
    inlineScripts: Array.isArray(src.inlineScripts) ? src.inlineScripts : [],
    iframeSrcs: Array.isArray(src.iframeSrcs) ? src.iframeSrcs : [],
    linkHrefs: Array.isArray(src.linkHrefs) ? src.linkHrefs : [],
    visibleText: typeof src.visibleText === "string" ? src.visibleText : "",
  };
}

function normalizeScripts(scriptsInput, inlineScripts) {
  const results = [];
  const seenSources = new Set();

  if (Array.isArray(scriptsInput)) {
    for (const item of scriptsInput) {
      if (typeof item === "string") {
        seenSources.add(item);
        results.push({ raw: item, inspection: inspectScriptContent(item) });
      } else if (item && typeof item === "object") {
        if (typeof item.deobfuscated === "string" && Array.isArray(item.findings)) {
          results.push({ raw: item.source || item.deobfuscated, inspection: item });
        } else if (typeof item.source === "string") {
          seenSources.add(item.source);
          results.push({ raw: item.source, inspection: inspectScriptContent(item.source) });
        } else if (item.inspection && typeof item.inspection === "object") {
          results.push({ raw: item.source || "", inspection: item.inspection });
        }
      }
    }
  }

  for (const inline of inlineScripts) {
    if (typeof inline === "string" && inline.trim() && !seenSources.has(inline)) {
      seenSources.add(inline);
      results.push({ raw: inline, inspection: inspectScriptContent(inline) });
    }
  }

  return results;
}

function collectWasmText(wasmList) {
  const strings = [];
  const markers = new Set();
  let suspiciousCount = 0;

  if (!Array.isArray(wasmList)) {
    return { strings, markers: [], suspiciousCount, count: 0 };
  }

  for (const mod of wasmList) {
    if (!mod || typeof mod !== "object") continue;
    let modSuspicious = false;
    if (Array.isArray(mod.markers)) {
      for (const m of mod.markers) {
        markers.add(String(m));
        modSuspicious = true;
      }
    }
    if (Array.isArray(mod.imports)) {
      for (const imp of mod.imports) {
        if (imp && (imp.module || imp.field)) {
          strings.push(`${imp.module || ""}.${imp.field || ""}`);
        }
      }
    }
    if (Array.isArray(mod.exports)) {
      for (const exp of mod.exports) {
        if (exp && exp.name) {
          strings.push(exp.name);
        }
      }
    }
    if (Array.isArray(mod.customNames)) {
      for (const name of mod.customNames) {
        if (typeof name === "string") strings.push(name);
      }
    }
    if (Array.isArray(mod.strings)) {
      for (const s of mod.strings) {
        if (typeof s === "string") strings.push(s);
      }
    }
    if (modSuspicious) {
      suspiciousCount += 1;
    }
  }

  return {
    strings,
    markers: Array.from(markers),
    suspiciousCount,
    count: wasmList.length,
  };
}

export function scoreSite(input = {}) {
  const threshold = resolveThreshold(input.threshold);
  const page = normalizeParsedPage(input);
  const rawHtml =
    typeof input.html === "string"
      ? input.html
      : typeof input.page?.html === "string"
        ? input.page.html
        : "";
  const scripts = normalizeScripts(input.scripts, page.inlineScripts);
  const wasmList = Array.isArray(input.wasm) ? input.wasm : [];
  const wasmInfo = collectWasmText(wasmList);

  const trace = [];
  const metaText = page.metaTags.map((m) => `${m.name}: ${m.content}`).join("\n");
  const scriptCorpus = scripts
    .map((s) => `${s.raw}\n${s.inspection.deobfuscated || ""}`)
    .join("\n");
  const wasmCorpus = `${wasmInfo.markers.join("\n")}\n${wasmInfo.strings.join("\n")}`;
  const fullCorpus = [
    page.title,
    metaText,
    page.scriptSrcs.join("\n"),
    page.iframeSrcs.join("\n"),
    page.linkHrefs.join("\n"),
    page.visibleText,
    scriptCorpus,
    wasmCorpus,
    rawHtml,
  ].join("\n");

  // --- Tier 1: Direct proxy signature short-circuit ---
  const tier1Hits = [];
  for (const sig of T1_DIRECT_SIGNATURES) {
    if (sig.pattern.test(fullCorpus)) {
      tier1Hits.push(sig.label);
    }
  }
  const tier1 = tier1Hits.length > 0;
  if (tier1) {
    trace.push(`T1 short-circuit: matched ${tier1Hits.join(", ")} -> score 100, BLOCK`);
  }

  // --- Tier 2: variableScanner (0 to 45) ---
  const scanTargetLower = `${scriptCorpus}\n${wasmCorpus}\n${page.scriptSrcs.join("\n")}`.toLowerCase();
  const matchedMarkers = new Set(wasmInfo.markers);
  for (const marker of T2_ALL_VARIABLE_MARKERS) {
    if (scanTargetLower.includes(marker.toLowerCase())) {
      matchedMarkers.add(marker);
    }
  }
  const variableMarkerList = Array.from(matchedMarkers);
  let varScore = 0;
  for (const marker of variableMarkerList) {
    const isHigh = T2_HIGH_SIGNAL_MARKERS.some(
      (h) => h.toLowerCase() === marker.toLowerCase()
    );
    varScore += isHigh ? 14 : 6;
  }
  varScore = clamp(varScore, 0, 45);
  if (varScore > 0) {
    trace.push(`T2 variableScanner: +${varScore} (${variableMarkerList.join(", ")})`);
  }

  // --- Tier 2: basic (0 to 25) ---
  const basicText = `${page.title}\n${metaText}\n${page.visibleText}`;
  let basicScore = 0;
  const basicHits = [];
  for (const kw of BASIC_PROXY_KEYWORDS) {
    if (kw.pattern.test(basicText)) {
      basicScore += kw.weight;
      basicHits.push(kw.label);
    }
  }
  if (page.iframeSrcs.length >= 4) {
    basicScore += 6;
    basicHits.push(`high iframe count (${page.iframeSrcs.length})`);
  }
  if (page.linkHrefs.length >= 150 && basicHits.length > 0) {
    basicScore += 4;
    basicHits.push(`high link count (${page.linkHrefs.length})`);
  }
  basicScore = clamp(basicScore, 0, 25);
  if (basicScore > 0) {
    trace.push(`T2 basic: +${basicScore} (${basicHits.join(", ")})`);
  }

  // --- Tier 2: scriptFingerprint (0 to 30) ---
  let scriptScore = 0;
  const scriptDetails = [];
  let maxObfScore = 0;
  let packerCount = 0;
  let evalCount = 0;

  for (const s of scripts) {
    const insp = s.inspection;
    if (insp.obfuscationScore > maxObfScore) {
      maxObfScore = insp.obfuscationScore;
    }
    if (insp.packer) packerCount += 1;
    if (
      Array.isArray(insp.findings) &&
      insp.findings.some((f) => f.kind === "eval_usage" || f.kind === "function_constructor")
    ) {
      evalCount += 1;
    }
  }

  if (maxObfScore >= 20) {
    const pts = Math.min(18, Math.round(maxObfScore * 0.22));
    scriptScore += pts;
    scriptDetails.push(`obfuscationScore=${maxObfScore}`);
  }
  if (packerCount > 0) {
    scriptScore += 10;
    scriptDetails.push(`packer=${packerCount}`);
  }
  if (evalCount > 0) {
    scriptScore += 5;
    scriptDetails.push(`dynamicEval=${evalCount}`);
  }
  if (wasmInfo.suspiciousCount > 0) {
    scriptScore += Math.min(15, wasmInfo.suspiciousCount * 10);
    scriptDetails.push(`suspiciousWasm=${wasmInfo.suspiciousCount}`);
  } else if (wasmInfo.count > 0 && maxObfScore >= 20) {
    scriptScore += 4;
    scriptDetails.push(`wasmCount=${wasmInfo.count}`);
  }
  scriptScore = clamp(scriptScore, 0, 30);
  if (scriptScore > 0) {
    trace.push(`T2 scriptFingerprint: +${scriptScore} (${scriptDetails.join(", ")})`);
  }

  // --- Tier 2: advancedDom (0 to 25) ---
  let domScore = 0;
  const domHits = [];
  const hasHiddenIframe =
    /<iframe\b[^>]*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0\b|width\s*=\s*["']?0["']?|height\s*=\s*["']?0["']?)/i.test(
      rawHtml
    ) || page.iframeSrcs.some((src) => /^about:blank$/i.test(src.trim()));
  if (hasHiddenIframe) {
    domScore += 10;
    domHits.push("hidden/about:blank iframe");
  }

  const hasSwRegister = /\bnavigator\.serviceWorker\.register\s*\(/i.test(
    `${scriptCorpus}\n${rawHtml}`
  );
  if (hasSwRegister) {
    domScore += 8;
    domHits.push("serviceWorker.register");
  }

  const hasCloakShell =
    /window\.open\s*\(\s*['"]about:blank['"]/i.test(`${scriptCorpus}\n${rawHtml}`) ||
    (/<iframe\b[^>]*(?:100vw|100vh|width\s*:\s*100%[\s\S]{0,40}height\s*:\s*100%)/i.test(rawHtml) &&
      /requestFullscreen/i.test(`${scriptCorpus}\n${rawHtml}`));
  if (hasCloakShell) {
    domScore += 10;
    domHits.push("fullscreen/cloak shell");
  }
  domScore = clamp(domScore, 0, 25);
  if (domScore > 0) {
    trace.push(`T2 advancedDom: +${domScore} (${domHits.join(", ")})`);
  }

  // --- Game-site detector (0 to 15) ---
  let gameScore = 0;
  const gameHits = [];
  const gameCorpus = `${page.title}\n${metaText}\n${page.visibleText}\n${page.scriptSrcs.join("\n")}`;
  for (const kw of GAME_SITE_KEYWORDS) {
    if (kw.pattern.test(gameCorpus)) {
      gameScore += kw.weight;
      gameHits.push(kw.label);
    }
  }
  gameScore = clamp(gameScore, 0, 15);
  if (gameScore > 0) {
    trace.push(`game detector: +${gameScore}/15 (${gameHits.join(", ")})`);
  }

  const detectors = [
    {
      name: "tier1",
      score: tier1 ? 100 : 0,
      hit: tier1,
      detail: tier1 ? `Direct proxy signature(s): ${tier1Hits.join(", ")}` : "No direct T1 signature",
    },
    {
      name: "variableScanner",
      score: varScore,
      hit: varScore > 0,
      detail:
        variableMarkerList.length > 0
          ? `Matched markers: ${variableMarkerList.join(", ")}`
          : "No proxy/transport markers",
    },
    {
      name: "basic",
      score: basicScore,
      hit: basicScore > 0,
      detail: basicHits.length > 0 ? basicHits.join(", ") : "No proxy keywords in page metadata",
    },
    {
      name: "scriptFingerprint",
      score: scriptScore,
      hit: scriptScore > 0,
      detail:
        scriptDetails.length > 0
          ? scriptDetails.join(", ")
          : `Clean scripts (${scripts.length} inspected, ${wasmInfo.count} wasm)`,
    },
    {
      name: "advancedDom",
      score: domScore,
      hit: domScore > 0,
      detail: domHits.length > 0 ? domHits.join(", ") : "No cloaking or hidden DOM patterns",
    },
    {
      name: "game",
      score: gameScore,
      hit: gameScore > 0,
      detail: gameHits.length > 0 ? gameHits.join(", ") : "No game-portal indicators",
    },
  ];

  // Combine into final score and verdict.
  // T1 short-circuits immediately with score 100 and BLOCK; no dilution.
  let score;
  let liveConfidence;
  let verdict;

  if (tier1) {
    score = 100;
    liveConfidence = 100;
    verdict = "BLOCK";
  } else {
    const t2Raw = varScore + basicScore + scriptScore + domScore + Math.round(gameScore * 0.5);
    score = clamp(Math.round(t2Raw), 0, 100);
    const hittingT2 = detectors.filter((d) => d.name !== "tier1" && d.hit).length;
    liveConfidence =
      score === 0 ? 0 : clamp(Math.round(score * 0.85 + hittingT2 * 5), 0, 100);
    verdict = score >= threshold ? "BLOCK" : "ALLOW";
    trace.push(`T2 aggregate: score=${score}, threshold=${threshold}, verdict=${verdict}`);
  }

  return {
    verdict,
    score,
    liveConfidence,
    threshold,
    tier1,
    proxy: {
      detected: tier1 || score >= threshold,
      tier1Hits,
      markers: variableMarkerList,
      score,
    },
    game: {
      score: gameScore,
      hits: gameHits,
    },
    trace,
    detectors,
  };
}

export function summarizeVerdict(verdict) {
  if (!verdict || typeof verdict !== "object") {
    return "ALLOW (score 0/100, threshold 47, no data)";
  }
  const label = verdict.verdict === "BLOCK" ? "BLOCK" : "ALLOW";
  const score =
    typeof verdict.score === "number"
      ? verdict.score
      : typeof verdict.proxy?.score === "number"
        ? verdict.proxy.score
        : 0;
  const threshold =
    typeof verdict.threshold === "number" ? verdict.threshold : AUDIT_THRESHOLDS.strict;
  const host = verdict.page?.hostAfterRedirects || verdict.page?.title || "target";

  let detail = "clean";
  if (verdict.tier1) {
    const hits = verdict.proxy?.tier1Hits || [];
    detail = hits.length > 0 ? `T1 hit: ${hits.slice(0, 3).join(", ")}` : "T1 hit";
  } else if (Array.isArray(verdict.detectors)) {
    const hitNames = verdict.detectors
      .filter((d) => d.hit && d.name !== "tier1")
      .map((d) => `${d.name}=${d.score}`);
    if (hitNames.length > 0) {
      detail = hitNames.join(", ");
    }
  }

  return `${label} (score ${score}/100, threshold ${threshold}, ${detail}) for ${host}`;
}

export function buildVerdict({ page = {}, scripts = [], wasm = [], threshold } = {}) {
  const parsed = normalizeParsedPage({ page });
  const normalizedScripts = normalizeScripts(scripts, parsed.inlineScripts);
  const wasmList = Array.isArray(wasm) ? wasm : [];

  const scored = scoreSite({
    page: parsed,
    html: typeof page.html === "string" ? page.html : "",
    scripts: normalizedScripts.map((s) => s.inspection),
    wasm: wasmList,
    threshold,
  });

  const deobfuscationFindings = [];
  for (const s of normalizedScripts) {
    if (Array.isArray(s.inspection.findings)) {
      for (const f of s.inspection.findings) {
        deobfuscationFindings.push(f);
      }
    }
  }

  const wasmFindings = [];
  for (const mod of wasmList) {
    if (!mod || typeof mod !== "object") continue;
    wasmFindings.push({
      valid: Boolean(mod.valid),
      sectionCount: Array.isArray(mod.sections) ? mod.sections.length : 0,
      importCount: Array.isArray(mod.imports) ? mod.imports.length : 0,
      exportCount: Array.isArray(mod.exports) ? mod.exports.length : 0,
      markers: Array.isArray(mod.markers) ? mod.markers : [],
      errors: Array.isArray(mod.errors) ? mod.errors : [],
    });
  }

  const reasons = [];
  if (scored.tier1) {
    reasons.push(
      `Tier 1 direct proxy signature detected: ${scored.proxy.tier1Hits.join(", ")}`
    );
  }
  for (const det of scored.detectors) {
    if (det.hit && det.name !== "tier1") {
      reasons.push(`${det.name} (+${det.score}): ${det.detail}`);
    }
  }
  if (typeof page.httpStatus === "number" && (page.httpStatus < 200 || page.httpStatus >= 400)) {
    reasons.push(`Upstream returned HTTP ${page.httpStatus}`);
  }
  if (reasons.length === 0) {
    reasons.push("No proxy, obfuscation, or cloaking signatures detected.");
  }

  const remediation = [];
  if (scored.tier1) {
    remediation.push(
      "Remove or isolate direct proxy runtime bundles and config globals from public routes."
    );
  }
  if (scored.detectors.some((d) => d.name === "variableScanner" && d.hit)) {
    remediation.push(
      "Audit referenced transport and rewrite identifiers (bare-mux, wisp, epoxy, rewriteUrl) for unintended exposure."
    );
  }
  if (scored.detectors.some((d) => d.name === "scriptFingerprint" && d.hit)) {
    remediation.push(
      "Replace packed or heavily obfuscated script bundles with readable, source-mapped builds."
    );
  }
  if (scored.detectors.some((d) => d.name === "advancedDom" && d.hit)) {
    remediation.push(
      "Remove hidden or about:blank cloaking iframes and restrict service worker scope."
    );
  }
  if (remediation.length === 0) {
    remediation.push("No remediation required; page stays below the configured threshold.");
  }

  const pageMeta = {
    title: parsed.title,
    hostAfterRedirects: page.hostAfterRedirects || "",
    sizeBytes:
      typeof page.sizeBytes === "number"
        ? page.sizeBytes
        : typeof page.html === "string"
          ? Buffer.byteLength(page.html, "utf8")
          : 0,
    latencyMs: typeof page.latencyMs === "number" ? page.latencyMs : 0,
    httpStatus: typeof page.httpStatus === "number" ? page.httpStatus : 200,
    parsed: {
      scripts: parsed.scriptSrcs.length + parsed.inlineScripts.length,
      frames: parsed.iframeSrcs.length,
      wasm: wasmList.length,
      links: parsed.linkHrefs.length,
    },
  };

  const result = {
    verdict: scored.verdict,
    summary: "",
    threshold: scored.threshold,
    liveConfidence: scored.liveConfidence,
    tier1: scored.tier1,
    proxy: scored.proxy,
    game: scored.game,
    trace: scored.trace,
    detectors: scored.detectors,
    page: pageMeta,
    deobfuscationFindings,
    wasmFindings,
    reasons,
    remediation,
  };

  result.summary = summarizeVerdict({ ...result, score: scored.score });
  return result;
}

function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;

  if (typeof headers.forEach === "function") {
    headers.forEach((value, key) => {
      const lower = String(key).toLowerCase();
      if (lower in out) {
        out[lower] = Array.isArray(out[lower]) ? [...out[lower], value] : [out[lower], value];
      } else {
        out[lower] = value;
      }
    });
    return out;
  }

  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      out[String(key).toLowerCase()] = value;
    }
  }
  return out;
}

function extractResumeHeaders(headers) {
  const resume = {};
  const setCookie = headers["set-cookie"];
  if (setCookie) {
    const list = Array.isArray(setCookie) ? setCookie : [String(setCookie)];
    const pairs = list
      .map((entry) => String(entry).split(";")[0].trim())
      .filter(Boolean);
    if (pairs.length > 0) {
      resume.cookie = pairs.join("; ");
    }
  }
  if (headers["x-csrf-token"]) {
    resume["x-csrf-token"] = String(headers["x-csrf-token"]);
  }
  return resume;
}

export function detectChallengeGate(response) {
  const empty = {
    gated: false,
    kind: "none",
    challengeUrl: null,
    detail: "No challenge gate detected",
    resumable: false,
    resumeHeaders: {},
  };

  if (!response || typeof response !== "object") {
    return empty;
  }

  const status = Number(response.status ?? response.statusCode ?? 200);
  const url = typeof response.url === "string" ? response.url : null;
  const headers = normalizeHeaders(response.headers);
  const body = String(response.body ?? response.html ?? response.text ?? "");
  const serverHeader = String(headers.server || "").toLowerCase();
  const cfMitigated = String(headers["cf-mitigated"] || "").toLowerCase();
  const resumeHeaders = extractResumeHeaders(headers);

  // 1. Anubis proof-of-work gate.
  if (
    /anubis_challenge|\/\.within\.website\/x\/cmd\/anubis/i.test(body) ||
    ("x-anubis-status" in headers || "x-anubis" in headers)
  ) {
    return {
      gated: true,
      kind: "anubis",
      challengeUrl: url,
      detail: "Anubis proof-of-work gate detected; hand off to visible browser to resume",
      resumable: true,
      resumeHeaders,
    };
  }

  // 2. Cloudflare Turnstile / managed challenge.
  if (
    /challenges\.cloudflare\.com\/turnstile|cf-turnstile|__cf_chl_opt|cf-chl-bypass/i.test(body) ||
    cfMitigated.includes("challenge") ||
    ((status === 403 || status === 503) &&
      serverHeader.includes("cloudflare") &&
      /just a moment|checking your browser/i.test(body))
  ) {
    return {
      gated: true,
      kind: "turnstile",
      challengeUrl: url,
      detail: "Cloudflare Turnstile or managed challenge detected; hand off to visible browser",
      resumable: true,
      resumeHeaders,
    };
  }

  // 3. CAPTCHA widgets (reCAPTCHA, hCaptcha, Arkose/FunCaptcha).
  if (
    /g-recaptcha|recaptcha\/api\.js|h-captcha|hcaptcha\.com\/1\/api\.js|arkoselabs|funcaptcha/i.test(
      body
    )
  ) {
    return {
      gated: true,
      kind: "captcha",
      challengeUrl: url,
      detail: "Interactive CAPTCHA gate detected; hand off to visible browser",
      resumable: true,
      resumeHeaders,
    };
  }

  // 4. Generic proof-of-work challenge.
  if (
    /altcha|proof-of-work|hashcash|jschl_vc|jschl_answer/i.test(body) ||
    "x-pow-challenge" in headers
  ) {
    return {
      gated: true,
      kind: "pow",
      challengeUrl: url,
      detail: "Proof-of-work challenge detected; hand off to visible browser",
      resumable: true,
      resumeHeaders,
    };
  }

  // 5. WAF block or rate-limit challenge page.
  if (
    (status === 403 || status === 429 || status === 503) &&
    ("x-datadome" in headers ||
      "x-sucuri-id" in headers ||
      /incapsula incident id|ddos-guard|access denied.*reference #/i.test(body))
  ) {
    return {
      gated: true,
      kind: "waf",
      challengeUrl: url,
      detail: `WAF challenge or block page detected (HTTP ${status})`,
      resumable: true,
      resumeHeaders,
    };
  }

  return empty;
}
