#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const NEEDLE = Buffer.from(
  "cross-project messaging is not allowed: sender project %q does not match recipient project %q",
  "utf8"
);

/** Parse ELF64 section headers into a map keyed by section name. */
export function parseElf64Sections(data) {
  if (data.length < 64 || !data.subarray(0, 4).equals(Buffer.from("\x7fELF", "latin1"))) {
    throw new Error("Not an ELF binary");
  }
  const eiClass = data[4];
  const eiData = data[5];
  if (eiClass !== 2 || eiData !== 1) {
    throw new Error("Only ELF64 little-endian binaries are supported");
  }
  const eShoff = Number(data.readBigUInt64LE(40));
  const eShentsize = data.readUInt16LE(58);
  const eShnum = data.readUInt16LE(60);
  const eShstrndx = data.readUInt16LE(62);

  if (eShstrndx >= eShnum) {
    throw new Error("Invalid ELF section header string table index");
  }

  const strShOff = eShoff + eShstrndx * eShentsize;
  const strOffset = Number(data.readBigUInt64LE(strShOff + 24));
  const strSize = Number(data.readBigUInt64LE(strShOff + 32));
  const shstr = data.subarray(strOffset, strOffset + strSize);

  const sections = new Map();
  for (let i = 0; i < eShnum; i += 1) {
    const shOff = eShoff + i * eShentsize;
    const shName = data.readUInt32LE(shOff);
    const shAddr = Number(data.readBigUInt64LE(shOff + 16));
    const shOffset = Number(data.readBigUInt64LE(shOff + 24));
    const shSize = Number(data.readBigUInt64LE(shOff + 32));
    const end = shstr.indexOf(0, shName);
    const name = shstr.subarray(shName, end === -1 ? shstr.length : end).toString("utf8");
    sections.set(name, { addr: shAddr, offset: shOffset, size: shSize });
  }
  return sections;
}

/** Locate the cmp/jne project check guard before the cross-project error formatting block. */
export function findPatchSite(data) {
  const sections = parseElf64Sections(data);
  const textSec = sections.get(".text");
  if (!textSec) throw new Error("Missing .text section");

  const strOff = data.indexOf(NEEDLE);
  if (strOff === -1) throw new Error("Cross-project error string not found in binary");

  let strVaddr = null;
  for (const sec of sections.values()) {
    if (strOff >= sec.offset && strOff < sec.offset + sec.size) {
      strVaddr = sec.addr + (strOff - sec.offset);
      break;
    }
  }
  if (strVaddr === null) throw new Error("Could not map error string offset to virtual address");

  const { addr: textAddr, offset: textOff, size: textSize } = textSec;
  const rawText = data.subarray(textOff, textOff + textSize);

  const xrefs = [];
  let pos = 0;
  while (true) {
    const idx = rawText.indexOf(0x8d, pos);
    if (idx === -1) break;
    pos = idx + 1;
    if (idx >= 1 && (rawText[idx - 1] === 0x48 || rawText[idx - 1] === 0x4c) && idx + 6 <= textSize) {
      const modrm = rawText[idx + 1];
      if ((modrm & 0xc7) === 0x05) {
        const disp = rawText.readInt32LE(idx + 2);
        const insnVaddr = textAddr + idx - 1;
        if (insnVaddr + 7 + disp === strVaddr) {
          xrefs.push(idx - 1);
        }
      }
    }
  }

  if (xrefs.length === 0) {
    throw new Error("Could not find .text XREF to cross-project error string");
  }

  const xrefRel = xrefs[0];
  const winStart = Math.max(0, xrefRel - 0x100);
  const windowBuf = rawText.subarray(winStart, xrefRel);

  let jneRel = null;
  let okTargetVaddr = null;
  for (let off = windowBuf.length - 13; off >= 0; off -= 1) {
    if (
      windowBuf[off] === 0xe8 &&
      windowBuf[off + 5] === 0x84 &&
      windowBuf[off + 6] === 0xc0 &&
      windowBuf[off + 7] === 0x0f &&
      windowBuf[off + 8] === 0x85
    ) {
      const rel32 = windowBuf.readInt32LE(off + 9);
      const jneVaddr = textAddr + winStart + off + 7;
      const targetVaddr = jneVaddr + 6 + rel32;
      if (targetVaddr > textAddr + xrefRel && targetVaddr < textAddr + xrefRel + 0x200) {
        jneRel = winStart + off;
        okTargetVaddr = targetVaddr;
        break;
      }
    }
  }

  if (jneRel === null || okTargetVaddr === null) {
    throw new Error("Could not locate memequal + jne guard before cross-project error");
  }

  const scanStart = Math.max(0, jneRel - 32);
  for (let rel = jneRel - 5; rel >= scanStart; rel -= 1) {
    const vaddr = textAddr + rel;
    if (rawText[rel] === 0xe9) {
      const disp = rawText.readInt32LE(rel + 1);
      if (vaddr + 5 + disp === okTargetVaddr) {
        return { fileOff: textOff + rel, vaddr, okTargetVaddr, alreadyPatched: true };
      }
    }
    if (rawText[rel] === 0x48 && rawText[rel + 1] === 0x39 && rawText[rel + 3] === 0x75) {
      const errRel8 = rawText.readInt8(rel + 4);
      const errTarget = vaddr + 5 + errRel8;
      if (errTarget > textAddr + jneRel && errTarget <= textAddr + xrefRel) {
        return { fileOff: textOff + rel, vaddr, okTargetVaddr, alreadyPatched: false };
      }
    }
  }

  throw new Error("Could not locate cmp/jne instruction pair for project equality check");
}

/** Patch, check, or restore cross-project messaging check in language_server. */
export function patchLanguageServer(lsPath, opts = {}) {
  const resolved = path.resolve(lsPath);
  const origPath = `${resolved}.orig`;

  if (opts.restore) {
    if (!fs.existsSync(origPath)) {
      throw new Error(`No backup found at ${origPath}`);
    }
    fs.copyFileSync(origPath, resolved);
    return { status: "restored", lsPath: resolved, origPath };
  }

  const data = fs.readFileSync(resolved);
  if (!data.subarray(0, 4).equals(Buffer.from("\x7fELF", "latin1"))) {
    return {
      status: "skipped",
      reason: "ELF64 x86_64 binary patch skipped on non-ELF platform",
      lsPath: resolved,
    };
  }

  const site = findPatchSite(data);
  if (opts.checkOnly) {
    return { status: site.alreadyPatched ? "patched" : "unpatched", lsPath: resolved, ...site };
  }

  if (site.alreadyPatched) {
    return { status: "already_patched", lsPath: resolved, origPath, ...site };
  }

  if (!fs.existsSync(origPath)) {
    fs.copyFileSync(resolved, origPath);
  }

  const rel32 = site.okTargetVaddr - (site.vaddr + 5);
  const patched = Buffer.from(data);
  patched[site.fileOff] = 0xe9;
  patched.writeInt32LE(rel32, site.fileOff + 1);

  const verified = findPatchSite(patched);
  if (
    !verified.alreadyPatched ||
    verified.fileOff !== site.fileOff ||
    verified.vaddr !== site.vaddr ||
    verified.okTargetVaddr !== site.okTargetVaddr
  ) {
    throw new Error("Post-patch verification failed");
  }

  const mode = fs.statSync(resolved).mode;
  const tmpPath = `${resolved}.tmp.${process.pid}`;
  try {
    fs.writeFileSync(tmpPath, patched, { mode });
    fs.chmodSync(tmpPath, mode);
    fs.renameSync(tmpPath, resolved);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }

  return { status: "patched", lsPath: resolved, origPath, ...site };
}
