import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  findCustomModelsPatchSite,
  patchLanguageServerCustomModels,
} from "../patches/antigravity/patch_ls_custom_models.mjs";

const HUB_GUARD_UNPATCHED = Buffer.from(
  "488b570866813a68750f1f000f85b2000000807a02620f85a8000000" +
    "80bf90040000000f859b000000" +
    "0f1f004885f6",
  "hex"
);

const HUB_GUARD_PATCHED = Buffer.from(
  "488b570866813a68750f1f000f85b2000000807a02620f85a8000000" +
    "80bf9004000000909090909090" +
    "0f1f004885f6",
  "hex"
);

/** Build a minimal ELF64 little-endian buffer containing .shstrtab and optional .text. */
function buildSyntheticElf64(textPayload, { textVaddr = 0x401000, includeText = true } = {}) {
  const shstrtab = Buffer.from("\0.shstrtab\0.text\0", "ascii");
  const shstrNameOff = 1;
  const textNameOff = 11;

  const ehdrSize = 64;
  const shstrOff = ehdrSize;
  const textOff = (shstrOff + shstrtab.length + 15) & ~15;
  const textBytes = includeText ? textPayload : Buffer.alloc(0);
  const shoff = (textOff + textBytes.length + 15) & ~15;

  const shentsize = 64;
  const shnum = includeText ? 3 : 2;
  const totalSize = shoff + shnum * shentsize;
  const buf = Buffer.alloc(totalSize);

  // ELF64 header
  buf.write("\x7fELF", 0, "latin1");
  buf[4] = 2; // ELFCLASS64
  buf[5] = 1; // ELFDATA2LSB
  buf[6] = 1; // EV_CURRENT
  buf.writeUInt16LE(2, 16); // ET_EXEC
  buf.writeUInt16LE(62, 18); // EM_X86_64
  buf.writeUInt32LE(1, 20); // EV_CURRENT
  buf.writeBigUInt64LE(BigInt(shoff), 40); // e_shoff
  buf.writeUInt16LE(ehdrSize, 52); // e_ehsize
  buf.writeUInt16LE(shentsize, 58); // e_shentsize
  buf.writeUInt16LE(shnum, 60); // e_shnum
  buf.writeUInt16LE(1, 62); // e_shstrndx = section 1 (.shstrtab)

  shstrtab.copy(buf, shstrOff);
  if (includeText) {
    textBytes.copy(buf, textOff);
  }

  // Section 1: .shstrtab
  const sh1 = shoff + shentsize;
  buf.writeUInt32LE(shstrNameOff, sh1);
  buf.writeUInt32LE(3, sh1 + 4); // SHT_STRTAB
  buf.writeBigUInt64LE(0n, sh1 + 16);
  buf.writeBigUInt64LE(BigInt(shstrOff), sh1 + 24);
  buf.writeBigUInt64LE(BigInt(shstrtab.length), sh1 + 32);

  // Section 2: .text
  if (includeText) {
    const sh2 = shoff + 2 * shentsize;
    buf.writeUInt32LE(textNameOff, sh2);
    buf.writeUInt32LE(1, sh2 + 4); // SHT_PROGBITS
    buf.writeBigUInt64LE(6n, sh2 + 8); // SHF_ALLOC | SHF_EXECINSTR
    buf.writeBigUInt64LE(BigInt(textVaddr), sh2 + 16);
    buf.writeBigUInt64LE(BigInt(textOff), sh2 + 24);
    buf.writeBigUInt64LE(BigInt(textBytes.length), sh2 + 32);
  }

  return { buf, textOff, textVaddr };
}

test("findCustomModelsPatchSite locates unpatched and patched sites accurately", () => {
  const pad = Buffer.alloc(48, 0xcc);
  const textPayload = Buffer.concat([pad, HUB_GUARD_UNPATCHED, pad]);
  const { buf, textOff, textVaddr } = buildSyntheticElf64(textPayload, { textVaddr: 0x693a000 });

  const site = findCustomModelsPatchSite(buf);
  const expectedCmpRel = pad.length + 28;
  const expectedJneRel = expectedCmpRel + 7;

  assert.equal(site.alreadyPatched, false);
  assert.equal(site.cmpFileOff, textOff + expectedCmpRel);
  assert.equal(site.cmpVaddr, textVaddr + expectedCmpRel);
  assert.equal(site.fileOff, textOff + expectedJneRel);
  assert.equal(site.vaddr, textVaddr + expectedJneRel);
  assert.equal(site.skipTargetVaddr, textVaddr + expectedJneRel + 6 + 0x9b);

  const patchedPayload = Buffer.concat([pad, HUB_GUARD_PATCHED, pad]);
  const { buf: patchedBuf } = buildSyntheticElf64(patchedPayload, { textVaddr: 0x693a000 });
  const patchedSite = findCustomModelsPatchSite(patchedBuf);
  assert.equal(patchedSite.alreadyPatched, true);
  assert.equal(patchedSite.fileOff, site.fileOff);
  assert.equal(patchedSite.vaddr, site.vaddr);
  assert.equal(patchedSite.skipTargetVaddr, null);
});

test("findCustomModelsPatchSite rejects missing, unguarded, or duplicate sites", () => {
  // Missing .text
  const { buf: noText } = buildSyntheticElf64(Buffer.alloc(0), { includeText: false });
  assert.throws(() => findCustomModelsPatchSite(noText), /Missing \.text/);

  // 0 matches
  const { buf: emptyText } = buildSyntheticElf64(Buffer.alloc(64, 0x90));
  assert.throws(() => findCustomModelsPatchSite(emptyText), /Could not locate/);

  // cmpb without preceding "hub" check
  const noHub = Buffer.concat([
    Buffer.alloc(40, 0x90),
    Buffer.from("80bf90040000000f859b000000", "hex"),
    Buffer.alloc(16, 0x90),
  ]);
  const { buf: noHubElf } = buildSyntheticElf64(noHub);
  assert.throws(() => findCustomModelsPatchSite(noHubElf), /Could not locate/);

  // 2 matches (ambiguous)
  const dup = Buffer.concat([HUB_GUARD_UNPATCHED, Buffer.alloc(32, 0xcc), HUB_GUARD_UNPATCHED]);
  const { buf: dupElf } = buildSyntheticElf64(dup);
  assert.throws(() => findCustomModelsPatchSite(dupElf), /Ambiguous/);
});

test("patchLanguageServerCustomModels checks, patches, is idempotent, verifies, and restores", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ls-custom-models-test-"));
  try {
    const lsPath = path.join(tmpDir, "language_server");
    const pad = Buffer.alloc(32, 0x90);
    const { buf: original } = buildSyntheticElf64(Buffer.concat([pad, HUB_GUARD_UNPATCHED, pad]));
    fs.writeFileSync(lsPath, original, { mode: 0o755 });

    // Check-only before patch: does not modify file or create .orig
    const preCheck = patchLanguageServerCustomModels(lsPath, { checkOnly: true });
    assert.equal(preCheck.status, "unpatched");
    assert.equal(preCheck.alreadyPatched, false);
    assert.equal(fs.existsSync(`${lsPath}.orig`), false);
    assert.equal(fs.readFileSync(lsPath).equals(original), true);

    // Patch
    const patchedRes = patchLanguageServerCustomModels(lsPath);
    assert.equal(patchedRes.status, "patched");
    assert.equal(fs.existsSync(`${lsPath}.orig`), true);
    assert.equal(fs.readFileSync(`${lsPath}.orig`).equals(original), true);
    assert.equal(fs.statSync(lsPath).mode & 0o777, 0o755);

    const onDisk = fs.readFileSync(lsPath);
    assert.deepEqual(
      onDisk.subarray(patchedRes.fileOff, patchedRes.fileOff + 6),
      Buffer.from([0x90, 0x90, 0x90, 0x90, 0x90, 0x90])
    );

    // Check-only after patch
    const postCheck = patchLanguageServerCustomModels(lsPath, { checkOnly: true });
    assert.equal(postCheck.status, "patched");
    assert.equal(postCheck.alreadyPatched, true);
    assert.equal(postCheck.fileOff, patchedRes.fileOff);

    // Idempotent second call
    const secondRes = patchLanguageServerCustomModels(lsPath);
    assert.equal(secondRes.status, "already_patched");
    assert.equal(fs.readFileSync(`${lsPath}.orig`).equals(original), true);

    // Restore
    const restoreRes = patchLanguageServerCustomModels(lsPath, { restore: true });
    assert.equal(restoreRes.status, "restored");
    assert.equal(fs.readFileSync(lsPath).equals(original), true);

    const afterRestoreCheck = patchLanguageServerCustomModels(lsPath, { checkOnly: true });
    assert.equal(afterRestoreCheck.status, "unpatched");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("patchLanguageServerCustomModels skips non-ELF files and errors on missing restore backup", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ls-custom-models-nonelf-"));
  try {
    const fakePath = path.join(tmpDir, "language_server");
    fs.writeFileSync(fakePath, Buffer.from("MZnot-an-elf-binary"));

    const skipped = patchLanguageServerCustomModels(fakePath);
    assert.equal(skipped.status, "skipped");

    assert.throws(
      () => patchLanguageServerCustomModels(fakePath, { restore: true }),
      /No backup found/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
