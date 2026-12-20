// Pure Node ESM WebAssembly binary inspector with zero external dependencies.
// Parses header, sections, imports, exports, custom names, and bounded ASCII
// strings to flag proxy, transport, and codec indicators.

export const WASM_PROXY_MARKERS = Object.freeze([
  "uv$config",
  "$scramjet",
  "__dynamic",
  "bare-mux",
  "epoxy",
  "libcurl",
  "wisp",
  "serviceWorker.register",
  "rewriteUrl",
  "codec",
  "socks5",
  "http-proxy",
  "mitm",
  "tls-fingerprint",
  "curl",
  "uv-loopback",
  "node-mux",
]);

export const WASM_SECTION_IDS = Object.freeze({
  0: 0,
  1: 1,
  2: 2,
  3: 3,
  4: 4,
  5: 5,
  6: 6,
  7: 7,
  8: 8,
  9: 9,
  10: 10,
  11: 11,
  12: 12,
});

export const WASM_SECTION_NAMES = Object.freeze({
  0: "Custom",
  1: "Type",
  2: "Import",
  3: "Function",
  4: "Memory",
  5: "Global",
  6: "Export",
  7: "Start",
  8: "Element",
  9: "Code",
  10: "Data",
  11: "DataCount",
  12: "DataCount",
});

const KIND_NAMES = Object.freeze({
  0: "func",
  1: "table",
  2: "memory",
  3: "global",
  4: "tag",
});

const MAX_STRINGS_PER_SECTION = 200;
const MAX_STRING_LENGTH = 256;
const MIN_STRING_LENGTH = 4;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function toUint8Array(input) {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return null;
}

function readUleb128(bytes, offset, end) {
  let result = 0;
  let shift = 0;
  let pos = offset;

  // Cap at 5 bytes to prevent 32-bit shift overflow on malformed inputs.
  for (let i = 0; i < 5; i += 1) {
    if (pos >= end) {
      return { ok: false, value: 0, nextOffset: pos, error: "Unexpected EOF while reading LEB128" };
    }
    const byte = bytes[pos];
    pos += 1;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { ok: true, value: result >>> 0, nextOffset: pos, error: null };
    }
    shift += 7;
  }

  return { ok: false, value: 0, nextOffset: pos, error: "LEB128 integer exceeds 32 bits" };
}

function readName(bytes, offset, end) {
  const lenRes = readUleb128(bytes, offset, end);
  if (!lenRes.ok) {
    return { ok: false, value: "", nextOffset: lenRes.nextOffset, error: lenRes.error };
  }
  const strStart = lenRes.nextOffset;
  const strEnd = strStart + lenRes.value;
  if (strEnd > end) {
    return { ok: false, value: "", nextOffset: end, error: "Name length exceeds section bounds" };
  }
  const value = utf8Decoder.decode(bytes.subarray(strStart, strEnd));
  return { ok: true, value, nextOffset: strEnd, error: null };
}

function skipLimits(bytes, offset, end) {
  if (offset >= end) {
    return { ok: false, nextOffset: end, error: "Unexpected EOF while reading limits flags" };
  }
  const flags = bytes[offset];
  let pos = offset + 1;
  const minRes = readUleb128(bytes, pos, end);
  if (!minRes.ok) {
    return { ok: false, nextOffset: minRes.nextOffset, error: minRes.error };
  }
  pos = minRes.nextOffset;
  if ((flags & 0x01) !== 0) {
    const maxRes = readUleb128(bytes, pos, end);
    if (!maxRes.ok) {
      return { ok: false, nextOffset: maxRes.nextOffset, error: maxRes.error };
    }
    pos = maxRes.nextOffset;
  }
  return { ok: true, nextOffset: pos, error: null };
}

function parseImportSection(bytes, start, end, imports, errors) {
  const countRes = readUleb128(bytes, start, end);
  if (!countRes.ok) {
    errors.push(`Import section count error: ${countRes.error}`);
    return;
  }
  let pos = countRes.nextOffset;

  for (let i = 0; i < countRes.value; i += 1) {
    if (pos >= end) {
      errors.push(`Import section truncated at entry ${i}`);
      return;
    }
    const modRes = readName(bytes, pos, end);
    if (!modRes.ok) {
      errors.push(`Import module name error at entry ${i}: ${modRes.error}`);
      return;
    }
    pos = modRes.nextOffset;

    const fieldRes = readName(bytes, pos, end);
    if (!fieldRes.ok) {
      errors.push(`Import field name error at entry ${i}: ${fieldRes.error}`);
      return;
    }
    pos = fieldRes.nextOffset;

    if (pos >= end) {
      errors.push(`Import kind missing at entry ${i}`);
      return;
    }
    const kindByte = bytes[pos];
    pos += 1;
    const kind = KIND_NAMES[kindByte] || `unknown(${kindByte})`;
    let typeIndex = null;

    if (kindByte === 0) {
      const idxRes = readUleb128(bytes, pos, end);
      if (!idxRes.ok) {
        errors.push(`Import func type index error at entry ${i}: ${idxRes.error}`);
        return;
      }
      typeIndex = idxRes.value;
      pos = idxRes.nextOffset;
    } else if (kindByte === 1) {
      // Table import: 1-byte element type followed by limits.
      if (pos >= end) {
        errors.push(`Import table elemtype missing at entry ${i}`);
        return;
      }
      pos += 1;
      const limRes = skipLimits(bytes, pos, end);
      if (!limRes.ok) {
        errors.push(`Import table limits error at entry ${i}: ${limRes.error}`);
        return;
      }
      pos = limRes.nextOffset;
    } else if (kindByte === 2) {
      const limRes = skipLimits(bytes, pos, end);
      if (!limRes.ok) {
        errors.push(`Import memory limits error at entry ${i}: ${limRes.error}`);
        return;
      }
      pos = limRes.nextOffset;
    } else if (kindByte === 3) {
      // Global import: 1-byte valtype and 1-byte mutability flag.
      if (pos + 2 > end) {
        errors.push(`Import global descriptor truncated at entry ${i}`);
        return;
      }
      pos += 2;
    } else if (kindByte === 4) {
      if (pos >= end) {
        errors.push(`Import tag attribute missing at entry ${i}`);
        return;
      }
      pos += 1;
      const idxRes = readUleb128(bytes, pos, end);
      if (!idxRes.ok) {
        errors.push(`Import tag type index error at entry ${i}: ${idxRes.error}`);
        return;
      }
      typeIndex = idxRes.value;
      pos = idxRes.nextOffset;
    } else {
      errors.push(`Unknown import kind ${kindByte} at entry ${i}`);
      return;
    }

    imports.push({
      module: modRes.value,
      field: fieldRes.value,
      kind,
      typeIndex,
    });
  }
}

function parseExportSection(bytes, start, end, exportsList, errors) {
  const countRes = readUleb128(bytes, start, end);
  if (!countRes.ok) {
    errors.push(`Export section count error: ${countRes.error}`);
    return;
  }
  let pos = countRes.nextOffset;

  for (let i = 0; i < countRes.value; i += 1) {
    if (pos >= end) {
      errors.push(`Export section truncated at entry ${i}`);
      return;
    }
    const nameRes = readName(bytes, pos, end);
    if (!nameRes.ok) {
      errors.push(`Export name error at entry ${i}: ${nameRes.error}`);
      return;
    }
    pos = nameRes.nextOffset;

    if (pos >= end) {
      errors.push(`Export kind missing at entry ${i}`);
      return;
    }
    const kindByte = bytes[pos];
    pos += 1;
    const kind = KIND_NAMES[kindByte] || `unknown(${kindByte})`;

    const idxRes = readUleb128(bytes, pos, end);
    if (!idxRes.ok) {
      errors.push(`Export index error at entry ${i}: ${idxRes.error}`);
      return;
    }
    pos = idxRes.nextOffset;

    exportsList.push({
      name: nameRes.value,
      kind,
      index: idxRes.value,
    });
  }
}

function extractAsciiStrings(bytes, start, end, maxStrings = MAX_STRINGS_PER_SECTION) {
  const found = [];
  let runStart = -1;

  for (let i = start; i <= end; i += 1) {
    const isPrintable = i < end && bytes[i] >= 0x20 && bytes[i] <= 0x7e;
    if (isPrintable) {
      if (runStart === -1) {
        runStart = i;
      }
      // Cap each extracted string so a long contiguous ASCII block cannot exhaust memory.
      if (i - runStart + 1 >= MAX_STRING_LENGTH) {
        found.push(utf8Decoder.decode(bytes.subarray(runStart, i + 1)));
        runStart = -1;
        if (found.length >= maxStrings) {
          break;
        }
      }
    } else if (runStart !== -1) {
      const len = i - runStart;
      if (len >= MIN_STRING_LENGTH) {
        found.push(utf8Decoder.decode(bytes.subarray(runStart, i)));
        if (found.length >= maxStrings) {
          break;
        }
      }
      runStart = -1;
    }
  }

  return found;
}

function collectMarkers(imports, exportsList, customNames, strings) {
  const haystack = [];
  for (const imp of imports) {
    haystack.push(`${imp.module}.${imp.field}`);
  }
  for (const exp of exportsList) {
    haystack.push(exp.name);
  }
  for (const cname of customNames) {
    haystack.push(cname);
  }
  for (const s of strings) {
    haystack.push(s);
  }

  const combined = haystack.join("\n").toLowerCase();
  const matched = [];
  for (const marker of WASM_PROXY_MARKERS) {
    if (combined.includes(marker.toLowerCase())) {
      matched.push(marker);
    }
  }
  return matched;
}

export function inspectWasm(buffer) {
  const baseResult = {
    valid: false,
    magic: null,
    version: null,
    sections: [],
    imports: [],
    exports: [],
    customNames: [],
    strings: [],
    markers: [],
    errors: [],
  };

  const bytes = toUint8Array(buffer);
  if (!bytes) {
    baseResult.errors.push("Input must be a Buffer, Uint8Array, or ArrayBuffer");
    return baseResult;
  }

  if (bytes.length < 8) {
    baseResult.errors.push(`Input too short for WebAssembly header: ${bytes.length} bytes`);
    return baseResult;
  }

  const magicValid =
    bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
  baseResult.magic = magicValid
    ? "\0asm"
    : Buffer.from(bytes.subarray(0, 4)).toString("hex");

  const version =
    (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  baseResult.version = version;

  if (!magicValid) {
    baseResult.errors.push(`Invalid WebAssembly magic bytes: 0x${baseResult.magic}`);
    return baseResult;
  }

  if (version !== 1) {
    baseResult.errors.push(`Unsupported WebAssembly version: ${version} (expected 1)`);
    return baseResult;
  }

  let offset = 8;
  while (offset < bytes.length) {
    const sectionStart = offset;
    const sectionId = bytes[offset];
    offset += 1;

    if (!(sectionId in WASM_SECTION_IDS)) {
      baseResult.errors.push(`Unknown WebAssembly section id ${sectionId} at offset ${sectionStart}`);
      break;
    }

    const sizeRes = readUleb128(bytes, offset, bytes.length);
    if (!sizeRes.ok) {
      baseResult.errors.push(`Section ${sectionId} size error at offset ${offset}: ${sizeRes.error}`);
      break;
    }

    const payloadStart = sizeRes.nextOffset;
    const payloadEnd = payloadStart + sizeRes.value;
    if (payloadEnd > bytes.length) {
      baseResult.errors.push(
        `Section ${sectionId} (${WASM_SECTION_NAMES[sectionId]}) truncated at offset ${sectionStart}`
      );
      break;
    }

    const sectionName = WASM_SECTION_NAMES[sectionId];
    baseResult.sections.push({
      id: WASM_SECTION_IDS[sectionId],
      name: sectionName,
      size: sizeRes.value,
      offset: sectionStart,
    });

    if (sectionId === 0) {
      const nameRes = readName(bytes, payloadStart, payloadEnd);
      if (nameRes.ok) {
        baseResult.customNames.push(nameRes.value);
        const extracted = extractAsciiStrings(bytes, nameRes.nextOffset, payloadEnd);
        for (const s of extracted) {
          baseResult.strings.push(s);
        }
      } else {
        baseResult.errors.push(`Custom section name error at offset ${sectionStart}: ${nameRes.error}`);
      }
    } else if (sectionId === 2) {
      parseImportSection(bytes, payloadStart, payloadEnd, baseResult.imports, baseResult.errors);
    } else if (sectionId === 6) {
      parseExportSection(bytes, payloadStart, payloadEnd, baseResult.exports, baseResult.errors);
    } else if (sectionId === 10) {
      const extracted = extractAsciiStrings(bytes, payloadStart, payloadEnd);
      for (const s of extracted) {
        baseResult.strings.push(s);
      }
    }

    offset = payloadEnd;
  }

  baseResult.markers = collectMarkers(
    baseResult.imports,
    baseResult.exports,
    baseResult.customNames,
    baseResult.strings
  );
  baseResult.valid = baseResult.errors.length === 0;
  return baseResult;
}
