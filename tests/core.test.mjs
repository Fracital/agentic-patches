import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyAsarPatch, inspectAsarStatus, restoreAsarPatch, sha256Integrity, verifyAsar, writeAsar } from "../core/asar.mjs";
import { syncPrompts, toAntigravityPrompt, toClaudePrompt } from "../core/prompt-sync.mjs";
import { auditStickers, ensureSticker, loadManifest } from "../core/stickers.mjs";
import { applyClaudePatches, getClaudeStatus, restoreClaudePatches } from "../patches/claude/index.mjs";

const require = createRequire(import.meta.url);
const { buildCombinedQuotaResponse, AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agentic-patches-test-"));
}

test("ASAR apply, verify, inspect, and restore round-trip", () => {
  const dir = makeTempDir();
  try {
    const asarPath = path.join(dir, "app.asar");
    const files = {
      "dist/utils.js": Buffer.from("function open() {\n  void loadHubWindowUrl(win, url, { skipBootstrapMint });\n}\n"),
      "dist/main.js": Buffer.from("async function boot() {\n  handle = await (0, languageServer_1.startAndMonitorLanguageServer)(x);\n}\n"),
      "dist/languageServer.js": Buffer.from(
        "function startLanguageServer(a) {\n  return new Promise((resolve, reject) => {\n    console.log(`Spawning: ${spawnCmd}`);\n  });\n}\n"
      ),
      "dist/preload.js": Buffer.from("contextBridge.exposeInMainWorld('native', {});\n"),
      "icon.png": Buffer.from("PNGDATA"),
    };

    const chunks = [];
    let offset = 0;
    const distFiles = {};
    for (const [rel, buf] of Object.entries(files)) {
      const entry = { offset: String(offset), size: buf.length, integrity: sha256Integrity(buf) };
      if (rel.startsWith("dist/")) {
        distFiles[rel.slice(5)] = entry;
      }
      chunks.push(buf);
      offset += buf.length;
    }

    const header = {
      files: {
        dist: { files: distFiles },
        "icon.png": {
          offset: String(offset - files["icon.png"].length),
          size: files["icon.png"].length,
          integrity: sha256Integrity(files["icon.png"]),
        },
      },
    };
    writeAsar(asarPath, header, chunks);

    const beforeStatus = inspectAsarStatus(asarPath);
    assert.equal(beforeStatus.patched, false);

    const customPatches = path.resolve("patches/antigravity/customPatches.js");
    const result = applyAsarPatch(asarPath, customPatches);
    assert.equal(result.patched, true);
    assert.equal(fs.existsSync(`${asarPath}.orig`), true);

    const afterStatus = inspectAsarStatus(asarPath);
    assert.equal(afterStatus.patched, true);
    assert.equal(afterStatus.hasOrigBackup, true);

    verifyAsar(asarPath);

    restoreAsarPatch(asarPath);
    assert.equal(inspectAsarStatus(asarPath).patched, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("accountProxy buildCombinedQuotaResponse merges groups and model buckets", () => {
  const sampleSummary = {
    accounts: [{ name: "default" }, { name: "secondary" }],
    mergedGroups: [
      {
        displayName: "Gemini",
        description: "Gemini models",
        buckets: [
          {
            bucketId: "flash",
            displayName: "Flash",
            window: "1h",
            resetTime: "2026-12-16T01:00:00Z",
            combinedRemainingFraction: 0.75,
          },
        ],
      },
    ],
    mergedModels: [
      {
        modelId: "gemini-2.5-pro",
        combinedRemainingFraction: 0.85,
        resetTime: "2026-12-16T01:00:00Z",
      },
    ],
  };

  const summaryResp = buildCombinedQuotaResponse("summary", sampleSummary);
  assert.equal(summaryResp.groups.length, 1);
  assert.equal(summaryResp.groups[0].buckets[0].remainingFraction, 0.75);

  const quotaResp = buildCombinedQuotaResponse("quota", sampleSummary);
  assert.equal(quotaResp.buckets.length, 1);
  assert.equal(quotaResp.buckets[0].modelId, "gemini-2.5-pro");
  assert.equal(quotaResp.buckets[0].remainingFraction, 0.85);
});

test("stickers manifest contains 27 entries and ensureSticker verifies SHA-256 + audit fixes mismatch", async () => {
  const manifest = loadManifest();
  assert.equal(manifest.count, 27);
  assert.equal(Object.keys(manifest.stickers).length, 27);

  const dir = makeTempDir();
  try {
    const cacheDir = path.join(dir, "cache");
    const brainDir = path.join(dir, "brain", "conv-1");
    fs.mkdirSync(brainDir, { recursive: true });

    const fakePayload = Buffer.from("GIF89a-transparent-test-payload");
    const fakeSha = crypto.createHash("sha256").update(fakePayload).digest("hex");
    const testManifest = {
      version: 1,
      count: 1,
      stickers: {
        "2": {
          id: 2,
          emoji: "ok",
          gif: "file_4486136.gif",
          size: fakePayload.length,
          sha256: fakeSha,
          transparent: true,
          url: "https://example.invalid/file_4486136.gif",
        },
      },
    };

    // Write an opaque/corrupt GIF into brainDir first.
    const targetGif = path.join(brainDir, "file_4486136.gif");
    fs.writeFileSync(targetGif, Buffer.from("OPAQUE_OLD_GIF"));

    const mockFetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => fakePayload,
    });

    const beforeAudit = await auditStickers({
      manifest: testManifest,
      dirs: [brainDir],
      fix: false,
    });
    assert.equal(beforeAudit.clean, false);
    assert.equal(beforeAudit.mismatched.length, 1);

    const fixedAudit = await auditStickers({
      manifest: testManifest,
      dirs: [brainDir],
      cacheDir,
      fix: true,
      fetchImpl: mockFetch,
    });
    assert.equal(fixedAudit.clean, true);
    assert.equal(fixedAudit.fixed.length, 1);
    assert.deepEqual(fs.readFileSync(targetGif), fakePayload);

    await assert.rejects(
      ensureSticker("2", {
        manifest: testManifest,
        cacheDir: path.join(dir, "empty-cache"),
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => Buffer.from("TAMPERED"),
        }),
      }),
      /Checksum mismatch/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("prompt sync adapts frontmatter and preserves Claude-only lil xan section", () => {
  const dir = makeTempDir();
  try {
    const claudeMd = path.join(dir, "CLAUDE.md");
    const agyRule = path.join(dir, "claude.md");

    const claudeContent = [
      "# Global notes",
      "",
      "## lil xan runs the joint",
      "",
      "Shared coordination text.",
      "",
      "If you are lil xan:",
      "- Keep monitor running.",
      "",
      "## Reply voice",
      "",
      "Stay warm.",
      "",
      "Every chat reply to master carries one sticker that fits the reply: send the",
      "matching animated GIF from `~/NekoWaifu-gif` with `SendUserFile` (display:",
      "render) in the same reply. `~/NekoWaifu-gif/stickers.json` maps each sticker",
      "id (0-26) to its emoji and GIF.",
      "",
    ].join("\n");

    fs.writeFileSync(claudeMd, claudeContent);

    const agyRendered = toAntigravityPrompt(claudeContent);
    assert.match(agyRendered, /^---\ntrigger: always_on\n---/);
    assert.match(agyRendered, /agentic-patches sticker get/);

    const claudeRoundTrip = toClaudePrompt(agyRendered, claudeContent);
    assert.doesNotMatch(claudeRoundTrip, /^---\ntrigger: always_on/);
    assert.match(claudeRoundTrip, /If you are lil xan:/);

    const res = syncPrompts({ claudeMd, antigravityRule: agyRule, from: "claude" });
    assert.equal(res.synced, true);
    assert.equal(fs.existsSync(agyRule), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("claude patch installer wires prompt-editor without dropping existing keys", () => {
  const dir = makeTempDir();
  try {
    const claudePaths = {
      root: dir,
      claudeMd: path.join(dir, "CLAUDE.md"),
      settingsJson: path.join(dir, "settings.json"),
      modsDir: path.join(dir, "mods"),
      promptEditorDir: path.join(dir, "mods", "prompt-editor"),
    };
    fs.writeFileSync(
      claudePaths.settingsJson,
      JSON.stringify({ env: { CUSTOM_FLAG: "keep-me" }, theme: "dark" }, null, 2)
    );

    const applied = applyClaudePatches({ claudePaths });
    assert.equal(applied.settingsUpdated, true);

    const st = getClaudeStatus({ claudePaths });
    assert.equal(st.promptEditorInstalled, true);
    assert.equal(st.promptEditorEnabled, true);

    const afterApply = JSON.parse(fs.readFileSync(claudePaths.settingsJson, "utf8"));
    assert.equal(afterApply.env.CUSTOM_FLAG, "keep-me");
    assert.equal(afterApply.theme, "dark");

    restoreClaudePatches({ claudePaths });
    const afterRestore = JSON.parse(fs.readFileSync(claudePaths.settingsJson, "utf8"));
    assert.equal(afterRestore.env.CUSTOM_FLAG, "keep-me");
    assert.equal(afterRestore.env.CLAUDE_CODE_PLUGIN_DIRS, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("live.js and live.css use Material 3 menu without legacy invented panels or hardcoded emails", () => {
  const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");

  assert.doesNotMatch(liveJs, /KNOWN_EMAILS/);
  assert.doesNotMatch(liveJs, /@gmail\.com/);
  assert.doesNotMatch(liveCss, /agy-dual-usage-panel/);
  assert.doesNotMatch(liveCss, /agy-account-trigger-pill/);
  assert.match(liveJs, /agy-account-menu/);
  assert.match(liveJs, /agy-chatbar-combined-note/);
  assert.match(liveJs, /data-agy-account-anchor/);
  assert.equal(typeof AccountProxyManager, "function");
});
