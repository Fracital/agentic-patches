#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseElf64Sections } from "./patch_ls_cross_project.mjs";

const CMP_IS_JETSKI = Buffer.from([0x80, 0xbf, 0x90, 0x04, 0x00, 0x00, 0x00]); // cmpb $0x0, 0x490(%rdi)
const HUB_PREFIX_CHECK = Buffer.from([0x66, 0x81, 0x3a, 0x68, 0x75]); // cmpw $0x7568, (%rdx) ("hu")
const HUB_SUFFIX_CHECK = Buffer.from([0x80, 0x7a, 0x02, 0x62]); // cmpb $0x62, 2(%rdx) ("b")
const NOP6 = Buffer.from([0x90, 0x90, 0x90, 0x90, 0x90, 0x90]);
const PRECEDING_WINDOW = 32;

export const CUSTOM_MODELS_GUARD_NOT_FOUND = "GUARD_NOT_FOUND";
export const CUSTOM_MODELS_SKIP_REASON = "hubCustomModels guard not present in this build";

export { parseElf64Sections };

/** Locate the is_jetski early-return jne guard in language_server.(*hubCustomModels).watch. */
export function findCustomModelsPatchSite(data) {
  const sections = parseElf64Sections(data);
  const textSec = sections.get(".text");
  if (!textSec) throw new Error("Missing .text section");

  const { addr: textAddr, offset: textOff, size: textSize } = textSec;
  if (textOff < 0 || textSize < 0 || textOff + textSize > data.length) {
    throw new Error("Invalid .text section bounds");
  }
  const rawText = data.subarray(textOff, textOff + textSize);

  const matches = [];
  let pos = 0;
  while (true) {
    const idx = rawText.indexOf(CMP_IS_JETSKI, pos);
    if (idx === -1) break;
    pos = idx + 1;

    const jneRel = idx + CMP_IS_JETSKI.length;
    if (jneRel + 6 > textSize) continue;

    const winStart = Math.max(0, idx - PRECEDING_WINDOW);
    const pre = rawText.subarray(winStart, idx);
    const prefixOff = pre.indexOf(HUB_PREFIX_CHECK);
    if (prefixOff === -1) continue;
    const suffixOff = pre.indexOf(HUB_SUFFIX_CHECK, prefixOff + HUB_PREFIX_CHECK.length);
    if (suffixOff === -1) continue;

    const jneBytes = rawText.subarray(jneRel, jneRel + 6);
    const vaddr = textAddr + jneRel;
    const fileOff = textOff + jneRel;
    const cmpVaddr = textAddr + idx;
    const cmpFileOff = textOff + idx;

    if (jneBytes[0] === 0x0f && jneBytes[1] === 0x85) {
      const rel32 = jneBytes.readInt32LE(2);
      matches.push({
        fileOff,
        vaddr,
        cmpFileOff,
        cmpVaddr,
        skipTargetVaddr: vaddr + 6 + rel32,
        alreadyPatched: false,
      });
    } else if (jneBytes.equals(NOP6)) {
      matches.push({
        fileOff,
        vaddr,
        cmpFileOff,
        cmpVaddr,
        skipTargetVaddr: null,
        alreadyPatched: true,
      });
    }
  }

  if (matches.length === 0) {
    const err = new Error("Could not locate hubCustomModels is_jetski guard in .text");
    err.code = CUSTOM_MODELS_GUARD_NOT_FOUND;
    throw err;
  }
  if (matches.length > 1) {
    throw new Error(`Ambiguous hubCustomModels is_jetski guard: found ${matches.length} matches`);
  }

  return matches[0];
}

/** Patch, check, or restore the hubCustomModels is_jetski guard in language_server. */
export function patchLanguageServerCustomModels(lsPath, opts = {}) {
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

  let site;
  try {
    site = findCustomModelsPatchSite(data);
  } catch (err) {
    if (err?.code === CUSTOM_MODELS_GUARD_NOT_FOUND) {
      return {
        status: "skipped",
        reason: CUSTOM_MODELS_SKIP_REASON,
        lsPath: resolved,
      };
    }
    throw err;
  }
  if (opts.checkOnly) {
    return { status: site.alreadyPatched ? "patched" : "unpatched", lsPath: resolved, ...site };
  }

  if (site.alreadyPatched) {
    return { status: "already_patched", lsPath: resolved, origPath, ...site };
  }

  if (!fs.existsSync(origPath)) {
    fs.copyFileSync(resolved, origPath);
  }

  const patched = Buffer.from(data);
  NOP6.copy(patched, site.fileOff);

  const verified = findCustomModelsPatchSite(patched);
  if (
    !verified.alreadyPatched ||
    verified.fileOff !== site.fileOff ||
    verified.vaddr !== site.vaddr ||
    verified.cmpFileOff !== site.cmpFileOff ||
    verified.cmpVaddr !== site.cmpVaddr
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const checkOnly = args.includes("--check");
  const restore = args.includes("--restore");
  const target = args.find((a) => !a.startsWith("-"));
  if (!target) {
    console.error("Usage: patch_ls_custom_models.mjs [--check|--restore] <language_server>");
    process.exit(1);
  }
  const result = patchLanguageServerCustomModels(target, { checkOnly, restore });
  console.log(JSON.stringify(result, null, 2));
}
