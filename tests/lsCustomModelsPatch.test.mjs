import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CUSTOM_MODELS_GUARD_NOT_FOUND,
  CUSTOM_MODELS_SKIP_REASON,
  findCustomModelsPatchSite,
  patchLanguageServerCustomModels,
} from "../patches/antigravity/patch_ls_custom_models.mjs";
import {
  applyAntigravityPatches,
  getAntigravityStatus,
} from "../patches/antigravity/index.mjs";
import {
  HOOK_MARKER,
  MAIN_HOOK_MARKER,
  LS_HOOK_MARKER,
  PRELOAD_HOOK_MARKER,
  sha256Integrity,
  writeAsar,
} from "../core/asar.mjs";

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
    if (process.platform !== "win32") assert.equal(fs.statSync(lsPath).mode & 0o777, 0o755);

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

test("patchLanguageServerCustomModels skips older ELF builds without hubCustomModels guard", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ls-custom-models-older-"));
  try {
    const lsPath = path.join(tmpDir, "language_server");
    const { buf: olderElf } = buildSyntheticElf64(Buffer.alloc(128, 0x90));
    fs.writeFileSync(lsPath, olderElf, { mode: 0o755 });

    // findCustomModelsPatchSite still throws with GUARD_NOT_FOUND code
    assert.throws(
      () => findCustomModelsPatchSite(olderElf),
      (err) => err instanceof Error && err.code === CUSTOM_MODELS_GUARD_NOT_FOUND
    );

    const checkRes = patchLanguageServerCustomModels(lsPath, { checkOnly: true });
    assert.deepEqual(checkRes, {
      status: "skipped",
      reason: CUSTOM_MODELS_SKIP_REASON,
      lsPath: path.resolve(lsPath),
    });

    const patchRes = patchLanguageServerCustomModels(lsPath);
    assert.deepEqual(patchRes, {
      status: "skipped",
      reason: CUSTOM_MODELS_SKIP_REASON,
      lsPath: path.resolve(lsPath),
    });
    assert.equal(fs.existsSync(`${lsPath}.orig`), false);
    assert.equal(fs.readFileSync(lsPath).equals(olderElf), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("patchLanguageServerCustomModels still throws on corrupt or ambiguous ELF files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ls-custom-models-err-"));
  try {
    // Truncated ELF header
    const truncPath = path.join(tmpDir, "ls_truncated");
    fs.writeFileSync(truncPath, Buffer.concat([Buffer.from("\x7fELF", "latin1"), Buffer.alloc(12)]));
    assert.throws(() => patchLanguageServerCustomModels(truncPath), /Not an ELF binary/);

    // Missing .text section
    const noTextPath = path.join(tmpDir, "ls_notext");
    const { buf: noTextElf } = buildSyntheticElf64(Buffer.alloc(0), { includeText: false });
    fs.writeFileSync(noTextPath, noTextElf);
    assert.throws(() => patchLanguageServerCustomModels(noTextPath), /Missing \.text/);

    // Truncated .text payload
    const badBoundsPath = path.join(tmpDir, "ls_badbounds");
    const { buf: fullElf } = buildSyntheticElf64(Buffer.alloc(64, 0x90));
    // Corrupt .text sh_size to exceed file length
    const shoff = Number(fullElf.readBigUInt64LE(40));
    const sh2 = shoff + 2 * 64;
    fullElf.writeBigUInt64LE(BigInt(fullElf.length + 4096), sh2 + 32);
    fs.writeFileSync(badBoundsPath, fullElf);
    assert.throws(() => patchLanguageServerCustomModels(badBoundsPath), /Invalid \.text section bounds/);

    // Ambiguous multi-match ELF
    const dupPath = path.join(tmpDir, "ls_dup");
    const dup = Buffer.concat([HUB_GUARD_UNPATCHED, Buffer.alloc(32, 0xcc), HUB_GUARD_UNPATCHED]);
    const { buf: dupElf } = buildSyntheticElf64(dup);
    fs.writeFileSync(dupPath, dupElf);
    assert.throws(() => patchLanguageServerCustomModels(dupPath), /Ambiguous/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

/** Build a minimal synthetic app.asar matching the hook points expected by core/asar.mjs. */
function writeSyntheticAppAsar(asarPath, { legacyPatched = false, invalid = false } = {}) {
  fs.mkdirSync(path.dirname(asarPath), { recursive: true });
  if (invalid) {
    fs.writeFileSync(asarPath, Buffer.from("not-an-asar"));
    return;
  }
  const files = {
    "utils.js": `${legacyPatched ? `${HOOK_MARKER} ` : ""}void loadHubWindowUrl(win, url, { skipBootstrapMint });\n`,
    "main.js": `${legacyPatched ? `${MAIN_HOOK_MARKER} ` : ""}handle = await (0, languageServer_1.startAndMonitorLanguageServer)();\n`,
    "languageServer.js":
      `function startLanguageServer() {\n` +
      `  return new Promise((resolve, reject) => {\n` +
      `    ${legacyPatched ? `${LS_HOOK_MARKER} ` : ""}console.log(\`Spawning: \${spawnCmd}\`);\n` +
      `  });\n` +
      `}\n`,
    "preload.js":
      `electron_1.contextBridge.exposeInMainWorld('orig', {});\n` +
      (legacyPatched ? `${PRELOAD_HOOK_MARKER}\n` : ""),
  };
  const header = { files: { dist: { files: {} } } };
  const chunks = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const buf = Buffer.from(text, "utf8");
    header.files.dist.files[name] = {
      offset: String(offset),
      size: buf.length,
      integrity: sha256Integrity(buf),
    };
    chunks.push(buf);
    offset += buf.length;
  }
  writeAsar(asarPath, header, chunks);
}

test("applyAntigravityPatches patches desktop install cleanly alongside older .prev/-og backups and reports corrupt/ambiguous ELF errors", () => {
  if (process.platform !== "linux") return;
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-apply-multi-"));
  const origHome = process.env.HOME;
  const origAsarEnv = process.env.AGY_ASAR_PATH;
  const origResEnv = process.env.AGY_RESOURCES_DIR;
  try {
    process.env.HOME = tmpHome;
    delete process.env.AGY_ASAR_PATH;
    delete process.env.AGY_RESOURCES_DIR;

    const appsDir = path.join(tmpHome, "Applications");
    const patchDir = path.join(tmpHome, ".local", "share", "antigravity-patch");

    // 1. Active desktop install with legacy pre-patched app.asar + clean app.asar.orig + modern language_server
    const mainRes = path.join(appsDir, "Antigravity-2.0", "resources");
    writeSyntheticAppAsar(path.join(mainRes, "app.asar.orig"), { legacyPatched: false });
    writeSyntheticAppAsar(path.join(mainRes, "app.asar"), { legacyPatched: true });
    const mainLs = path.join(mainRes, "bin", "language_server");
    fs.mkdirSync(path.dirname(mainLs), { recursive: true });
    const pad = Buffer.alloc(32, 0x90);
    const { buf: modernElf } = buildSyntheticElf64(Buffer.concat([pad, HUB_GUARD_UNPATCHED, pad]));
    fs.writeFileSync(mainLs, modernElf, { mode: 0o755 });

    // 2. Older .prev backup with valid ASAR and older language_server lacking hubCustomModels guard
    const prevRes = path.join(appsDir, "Antigravity-2.0.prev", "resources");
    writeSyntheticAppAsar(path.join(prevRes, "app.asar"));
    const prevLs = path.join(prevRes, "bin", "language_server");
    fs.mkdirSync(path.dirname(prevLs), { recursive: true });
    const { buf: olderElf } = buildSyntheticElf64(Buffer.alloc(128, 0x90));
    fs.writeFileSync(prevLs, olderElf, { mode: 0o755 });

    // 3. Older -og backup with broken ASAR and older language_server lacking hubCustomModels guard
    const ogRes = path.join(appsDir, "Antigravity-2.0-og", "resources");
    writeSyntheticAppAsar(path.join(ogRes, "app.asar"), { invalid: true });
    const ogLs = path.join(ogRes, "bin", "language_server");
    fs.mkdirSync(path.dirname(ogLs), { recursive: true });
    fs.writeFileSync(ogLs, olderElf, { mode: 0o755 });

    // 4. Install with ambiguous multi-match language_server (must still report status: "error")
    const dupRes = path.join(appsDir, "Antigravity-2.0-dup", "resources");
    writeSyntheticAppAsar(path.join(dupRes, "app.asar"));
    const dupLs = path.join(dupRes, "bin", "language_server");
    fs.mkdirSync(path.dirname(dupLs), { recursive: true });
    const dupPayload = Buffer.concat([HUB_GUARD_UNPATCHED, Buffer.alloc(32, 0xcc), HUB_GUARD_UNPATCHED]);
    const { buf: dupElf } = buildSyntheticElf64(dupPayload);
    fs.writeFileSync(dupLs, dupElf, { mode: 0o755 });

    const res = applyAntigravityPatches({ patchDir, skipPrefs: true });
    assert.equal(res.installs, 4);

    const byAsar = new Map(res.asarResults.map((r) => [r.asarPath, r]));
    assert.equal(byAsar.get(path.join(mainRes, "app.asar"))?.patched, true);
    assert.equal(byAsar.get(path.join(prevRes, "app.asar"))?.patched, true);
    assert.equal(byAsar.get(path.join(ogRes, "app.asar"))?.status, "error");
    assert.equal(byAsar.get(path.join(dupRes, "app.asar"))?.patched, true);

    const byCm = new Map(res.lsCustomModelsResults.map((r) => [r.lsPath, r]));
    assert.equal(byCm.get(mainLs)?.status, "patched");
    assert.deepEqual(byCm.get(prevLs), {
      status: "skipped",
      reason: CUSTOM_MODELS_SKIP_REASON,
      lsPath: prevLs,
    });
    assert.deepEqual(byCm.get(ogLs), {
      status: "skipped",
      reason: CUSTOM_MODELS_SKIP_REASON,
      lsPath: ogLs,
    });
    assert.equal(byCm.get(dupLs)?.status, "error");
    assert.match(byCm.get(dupLs)?.error || "", /Ambiguous/);

    // Verify getAntigravityStatus matches
    const status = getAntigravityStatus({ patchDir });
    const statusByDir = new Map(status.installations.map((i) => [i.resourcesDir, i]));
    assert.equal(statusByDir.get(mainRes)?.asar.patched, true);
    assert.equal(statusByDir.get(mainRes)?.languageServerCustomModels.status, "patched");
    assert.deepEqual(statusByDir.get(prevRes)?.languageServerCustomModels, {
      status: "skipped",
      reason: CUSTOM_MODELS_SKIP_REASON,
      lsPath: prevLs,
    });
    assert.equal(statusByDir.get(dupRes)?.languageServerCustomModels.status, "error");
  } finally {
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (origAsarEnv !== undefined) process.env.AGY_ASAR_PATH = origAsarEnv;
    if (origResEnv !== undefined) process.env.AGY_RESOURCES_DIR = origResEnv;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
