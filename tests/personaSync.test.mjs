import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const accountProxy = require("../patches/antigravity/accountProxy.js");
const personaMod = require("../patches/antigravity/personaMod.js");

function withEnv(patch, fn) {
  const prev = {};
  for (const k of Object.keys(patch)) {
    prev[k] = process.env[k];
    if (patch[k] === undefined) delete process.env[k];
    else process.env[k] = patch[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(patch)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("buildLocalCredentialBundle includes personaFiles from config personas dir", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-persona-bundle-"));
  const cfgDir = path.join(tmpDir, "cfg");
  const personasDir = path.join(cfgDir, "personas");
  fs.mkdirSync(personasDir, { recursive: true });
  const epsilon = {
    id: "kali-epsilon",
    name: "Kali Epsilon",
    system: "EPSILON_TEST_PROMPT",
    levels: ["low", "medium", "high", "max"],
  };
  fs.writeFileSync(path.join(personasDir, "kali-epsilon.json"), JSON.stringify(epsilon), "utf8");
  fs.writeFileSync(path.join(personasDir, ".hidden.json"), JSON.stringify({ system: "HIDE" }), "utf8");

  try {
    withEnv(
      {
        HOME: tmpDir,
        AGENTIC_PATCHES_CONFIG_DIR: cfgDir,
        AGY_ACCOUNT_STATE_DIR: path.join(tmpDir, "state"),
      },
      () => {
        const bundle = accountProxy.buildLocalCredentialBundle();
        assert.ok(bundle.personaFiles && typeof bundle.personaFiles === "object");
        assert.ok(typeof bundle.personaFiles["kali-epsilon.json"] === "string");
        assert.equal(bundle.personaFiles[".hidden.json"], undefined);
        const decoded = JSON.parse(Buffer.from(bundle.personaFiles["kali-epsilon.json"], "base64").toString("utf8"));
        assert.equal(decoded.id, "kali-epsilon");
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("extractRemoteCredentialBundle writes valid personaFiles, skips unsafe names, and enables kali-neon", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-persona-extract-"));
  const profilesDir = path.join(tmpDir, "profiles");
  const personasDir = path.join(tmpDir, "personas");
  const epsilonJson = JSON.stringify({
    id: "kali-epsilon",
    name: "Kali Epsilon",
    system: "BASE_EPSILON_PROMPT",
    levels: ["low", "medium", "high", "max"],
    tool_use: true,
    reasoning: true,
  });

  try {
    const res = accountProxy.extractRemoteCredentialBundle(
      {
        profiles: {},
        personaFiles: {
          "kali-epsilon.json": Buffer.from(epsilonJson, "utf8").toString("base64"),
          "../evil.json": Buffer.from(epsilonJson, "utf8").toString("base64"),
          ".dot.json": Buffer.from(epsilonJson, "utf8").toString("base64"),
          "no-system.json": Buffer.from(JSON.stringify({ id: "bad" }), "utf8").toString("base64"),
        },
      },
      profilesDir,
      { personasDir, syncClaude: false }
    );

    assert.equal(res.filesWritten, 1);
    assert.equal(fs.existsSync(path.join(personasDir, "kali-epsilon.json")), true);
    assert.equal(fs.existsSync(path.join(tmpDir, "evil.json")), false);
    assert.equal(fs.existsSync(path.join(personasDir, ".dot.json")), false);
    assert.equal(fs.existsSync(path.join(personasDir, "no-system.json")), false);

    const loaded = personaMod.loadPersonas([personasDir]);
    const neon = loaded.find((p) => p.id === "kali-neon");
    const helium = loaded.find((p) => p.id === "kali-helium");
    assert.ok(neon, "kali-neon should be synthesized");
    assert.equal(neon.name, "Kali Neon");
    assert.equal(neon.pickerHidden, false);
    assert.ok(helium, "kali-helium should be synthesized");
    assert.equal(helium.name, "Kali Helium");
    assert.equal(helium.pickerHidden, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("REMOTE_SYNC_PY compiles cleanly and includes personaFiles", () => {
  assert.ok(accountProxy.REMOTE_SYNC_PY.includes("personaFiles"));
  const res = spawnSync("python3", ["-c", "import sys; compile(sys.stdin.read(), '<remote_sync>', 'exec')"], {
    input: accountProxy.REMOTE_SYNC_PY,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr || "python3 compile failed");
});

test("bundled kali-epsilon.json loads from default dirs with empty HOME and syncs to patchDir", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bundled-personas-"));
  const patchDir = path.join(tmpDir, "patch-dir");
  try {
    await withEnv({ HOME: tmpDir }, async () => {
      const dirs = personaMod.getDefaultPersonaDirs();
      const bundledDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
      assert.ok(dirs.includes(bundledDir), `expected ${bundledDir} in default persona dirs`);

      const loaded = personaMod.loadPersonas();
      const byId = new Map(loaded.map((p) => [p.id, p]));
      assert.ok(byId.has("kali-epsilon"), "expected bundled kali-epsilon");
      assert.ok(byId.has("kali-neon"), "expected synthesized kali-neon");
      assert.equal(byId.get("kali-neon").pickerHidden, false);
      assert.ok(byId.has("kali-helium"), "expected synthesized kali-helium");
      assert.equal(byId.get("kali-helium").pickerHidden, false);

      const { syncRuntimePatchDir } = await import("../patches/antigravity/index.mjs");
      syncRuntimePatchDir(patchDir);
      assert.equal(fs.existsSync(path.join(patchDir, "personas", "kali-epsilon.json")), true);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
