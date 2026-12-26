import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { writeAsar } from "../core/asar.mjs";
import {
  applyOpenCodePatches,
  discoverOpenCodeDesktopInstallations,
  getOpenCodeStatus,
  inspectOpenCodeDesktopAsar,
  restoreOpenCodePatches,
} from "../patches/opencode/index.mjs";
import { addPluginToJsonc, removePluginFromJsonc, scanJsonc } from "../patches/opencode/configJsonc.mjs";

const sourceGui = path.resolve("patches/opencode/plugin/gui-experimental.cjs");

async function isolated(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-desktop-test-"));
  try {
    const configPath = path.join(root, "config", "opencode.jsonc");
    const dataDir = path.join(root, "data");
    const asarPath = path.join(root, "source.asar");
    const opts = { home: root, configPath, dataDir, asarPath };
    return await fn({ root, opts, asarPath, configPath, dataDir });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function fixtureAsar(filePath, supported = true) {
  const files = {
    "package.json": JSON.stringify({ name: "@opencode/desktop", version: "2.5.1", main: "./out/main/index.js" }),
    "out/main/index.js": "const main = true;",
    "out/main/host-abc.js": supported ? "const anchor='gui-experimental @opencode/plugin/gui';" : "const anchor='not recognized';",
  };
  const header = { files: {} };
  const chunks = [];
  let offset = 0;
  for (const [name, src] of Object.entries(files)) {
    const data = Buffer.from(src);
    let dir = header;
    const parts = name.split("/");
    for (const segment of parts.slice(0, -1)) {
      dir.files[segment] ||= { files: {} };
      dir = dir.files[segment];
    }
    dir.files[parts.at(-1)] = { size: data.length, offset: String(offset) };
    chunks.push(data);
    offset += data.length;
  }
  writeAsar(filePath, header, chunks);
}

test("OpenCode installed ASAR supports verified native GUI plugin anchor without modifying source", () => {
  const realPath = "/opt/OpenCode/resources/app.asar";
  if (!fs.existsSync(realPath)) return;
  const before = fs.statSync(realPath);
  const inspection = inspectOpenCodeDesktopAsar(realPath);
  assert.equal(inspection.exists, true);
  assert.equal(inspection.guiSupported, true, inspection.reason);
  assert.match(inspection.anchor, /^out\/main\/host-.*\.js$/);
  assert.ok(inspection.version);
  assert.deepEqual([fs.statSync(realPath).size, fs.statSync(realPath).mtimeMs], [before.size, before.mtimeMs]);
});

test("OpenCode discovery selects explicit ASAR path and reports unsupported builds", () => isolated(({ opts, asarPath }) => {
  fixtureAsar(asarPath, false);
  const found = discoverOpenCodeDesktopInstallations(opts);
  assert.equal(found.length, 1);
  assert.equal(found[0].guiSupported, false);
  const before = fs.readFileSync(asarPath);
  assert.throws(() => applyOpenCodePatches(opts), /unpatchable/);
  assert.equal(fs.readFileSync(asarPath).equals(before), true);
  assert.equal(fs.existsSync(opts.configPath), false);
}));

test("OpenCode JSONC registration preserves comments, escapes and other plugin entries", () => {
  const original = '{\n// server plugin settings\n"nickname": "plugins: [one,] and comma,] inside string",\n"plugins": [\n  "existing", /* keep */\n],\n"other": { "plugins": ["nested"] },\n}\n';
  const added = addPluginToJsonc(original, "/home/test/plugin");
  assert.equal(added.changed, true);
  assert.match(added.text, /\/\/ server plugin settings/);
  assert.match(added.text, /\/\* keep \*\//);
  assert.deepEqual(scanJsonc(added.text).value.plugins, ["existing", "/home/test/plugin"]);
  assert.equal(scanJsonc(added.text).value.other.plugins[0], "nested");
  assert.equal(scanJsonc(added.text).value.nickname, "plugins: [one,] and comma,] inside string");
  assert.equal(addPluginToJsonc(added.text, "/home/test/plugin").changed, false);
  const removed = removePluginFromJsonc(added.text, "/home/test/plugin");
  assert.deepEqual(scanJsonc(removed.text).value.plugins, ["existing"]);
});

test("OpenCode native GUI overlay installs idempotently, backs up config, and restores exact original", () => isolated(({ opts, asarPath, configPath }) => {
  fixtureAsar(asarPath);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const original = '{\n  // Preserve custom UI options\n  "theme": "night",\n  "plugins": ["existing-plugin",],\n}\n';
  fs.writeFileSync(configPath, original);
  const originalAsar = fs.readFileSync(asarPath);

  const first = applyOpenCodePatches(opts);
  assert.equal(first.applied, true);
  assert.equal(first.installed, true);
  assert.equal(first.asarModified, false);
  assert.equal(getOpenCodeStatus(opts).configRegistered, true);
  assert.ok(fs.existsSync(first.pluginDir));
  assert.ok(fs.existsSync(first.statePath));
  assert.equal(fs.readFileSync(`${configPath}.agentic-patches-opencode.bak`, "utf8"), original);
  if (process.platform !== "win32") assert.equal(fs.statSync(`${configPath}.agentic-patches-opencode.bak`).mode & 0o777, 0o600);
  assert.deepEqual(scanJsonc(fs.readFileSync(configPath, "utf8")).value.plugins, ["existing-plugin", first.pluginDir]);

  const second = applyOpenCodePatches(opts);
  assert.equal(second.updated, false);
  assert.equal(second.installed, true);
  assert.equal(fs.readFileSync(asarPath).equals(originalAsar), true);
  assert.equal(fs.existsSync(`${asarPath}.agentic-bak`), false);

  const restored = restoreOpenCodePatches(opts);
  assert.equal(restored.restored, true);
  assert.equal(fs.readFileSync(configPath, "utf8"), original);
  assert.equal(fs.existsSync(first.statePath), false);
  assert.equal(fs.existsSync(`${configPath}.agentic-patches-opencode.bak`), false);
  assert.equal(fs.existsSync(path.join(first.pluginDir, "gui-experimental.cjs")), false);
  assert.equal(fs.readFileSync(asarPath).equals(originalAsar), true);
  assert.equal(applyOpenCodePatches(opts).installed, true, "reinstall works after restore");
}));

test("OpenCode restore keeps concurrent user config changes and never removes modified plugin files", () => isolated(({ opts, asarPath, configPath }) => {
  fixtureAsar(asarPath);
  const install = applyOpenCodePatches(opts);
  const userConfig = fs.readFileSync(configPath, "utf8").replace("\n}", ',\n  "userOption": true\n}');
  fs.writeFileSync(configPath, userConfig);
  const guiPath = path.join(install.pluginDir, "gui-experimental.cjs");
  fs.appendFileSync(guiPath, "\n// user modification\n");
  assert.throws(() => restoreOpenCodePatches(opts), /modified OpenCode plugin/);
  assert.equal(fs.readFileSync(configPath, "utf8"), userConfig);
  fs.writeFileSync(guiPath, fs.readFileSync(sourceGui));
  const result = restoreOpenCodePatches(opts);
  assert.equal(result.restored, true);
  const after = scanJsonc(fs.readFileSync(configPath, "utf8")).value;
  assert.equal(after.userOption, true);
  assert.deepEqual(after.plugins, []);
}));

test("OpenCode applies and removes a new global config without leaving residual files", () => isolated(({ opts, asarPath, configPath }) => {
  fixtureAsar(asarPath);
  assert.equal(fs.existsSync(configPath), false);
  const applied = applyOpenCodePatches(opts);
  assert.equal(applied.installed, true);
  assert.deepEqual(scanJsonc(fs.readFileSync(configPath, "utf8")).value.plugins, [applied.pluginDir]);
  const restored = restoreOpenCodePatches(opts);
  assert.equal(restored.restored, true);
  assert.equal(fs.existsSync(configPath), false);
  assert.equal(fs.existsSync(applied.statePath), false);
  assert.equal(fs.existsSync(applied.pluginDir), false);
}));

test("OpenCode rejects malformed global JSONC and refuses to overwrite unmanaged plugin files", () => isolated(({ opts, asarPath, configPath, dataDir }) => {
  fixtureAsar(asarPath);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, "{ invalid config\n");
  assert.throws(() => applyOpenCodePatches(opts));
  assert.equal(fs.readFileSync(configPath, "utf8"), "{ invalid config\n");
  assert.equal(fs.existsSync(`${configPath}.agentic-patches-opencode.bak`), false);
  fs.writeFileSync(configPath, "{}\n");
  const dir = path.join(dataDir, "opencode-desktop-plugin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), '{"name":"custom-user-plugin"}');
  assert.throws(() => applyOpenCodePatches(opts), /Refusing to overwrite non-managed OpenCode plugin file/);
  assert.equal(fs.readFileSync(configPath, "utf8"), "{}\n");
  assert.equal(fs.existsSync(`${configPath}.agentic-patches-opencode.bak`), false);
}));

test("OpenCode GUI plugin exposes backend settings and authenticated desktop-sidecar RPC without revealing credentials", async () => {
  const source = fs.readFileSync(sourceGui, "utf8");
  const definitions = [];
  const token = (kind) => ({ kind });
  const schema = { Struct: (value) => value, String: token("string"), Boolean: token("boolean"), Array: () => token("array") };
  const registry = { Command: Symbol("Command"), SettingsPage: Symbol("SettingsPage") };
  const module = { exports: {} };
  const calls = [];
  const mockedFetch = async (url, opts) => {
    calls.push({ url: String(url), authorization: opts.headers.Authorization });
    const pathname = new URL(url).pathname;
    const result = pathname === "/api/info" ? { version: "2.5.1" }
      : pathname === "/api/provider" ? { data: [{ id: "opencode" }] }
        : { data: [{ id: "opencode/example", providerID: "opencode" }] };
    return { ok: true, headers: { get: () => null }, text: async () => JSON.stringify(result) };
  };
  vm.runInNewContext(source, {
    module,
    require: (name) => {
      if (name === "effect") return { Schema: schema };
      if (name === "@opencode/plugin/gui") return {
        ...registry,
        Plugin: { define: (definition) => { definitions.push(definition); return definition; } },
        Ipc: { define: (spec) => spec },
      };
      throw new Error(`unexpected GUI module: ${name}`);
    },
    fetch: mockedFetch,
    URL, setTimeout, clearTimeout, AbortController,
  });
  assert.equal(definitions.length, 1);
  const plugin = module.exports;
  const contributions = [];
  const registered = {};
  let store = { value: { mode: "sidecar", serverUrl: "http://127.0.0.1:4096", preferredModel: "" }, set: (value) => { store.value = value; } };
  plugin.main({
    storage: { store: () => store },
    provide: (spec, implementation) => { registered.token = spec; registered.api = implementation; },
    serverEndpoints: { get: () => ({ url: "http://127.0.0.1:7000", headers: { Authorization: "secret-not-for-window" } }) },
  });
  assert.equal(registered.token.id, "agentic-patches-opencode.backend");
  const inspected = await registered.api.inspect(null, {});
  assert.equal(inspected.ok, true);
  assert.equal(inspected.version, "2.5.1");
  assert.deepEqual(Array.from(inspected.providers), ["opencode"]);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].authorization, "secret-not-for-window");
  assert.equal(JSON.stringify(inspected).includes("secret-not-for-window"), false);
  assert.throws(() => registered.api.saveConfig({ mode: "local", serverUrl: "http://evil.example", preferredModel: "" }), /local HTTP/);
  const saved = registered.api.saveConfig({ mode: "local", serverUrl: "http://localhost:4096", preferredModel: "opencode/example" });
  assert.equal(saved.preferredModel, "opencode/example");
  const local = await registered.api.inspect(null, {});
  assert.equal(local.mode, "local");
  assert.ok(calls.slice(3).every((call) => call.url.startsWith("http://localhost:4096/")));
  assert.ok(calls.slice(3).every((call) => call.authorization === undefined));
  plugin.setup({
    add: (registryType, data) => { contributions.push({ registryType, data }); },
    main: () => registered.api,
    t: (key) => key,
    layout: { settings: () => {} },
  });
  const page = contributions.find((entry) => entry.registryType === registry.SettingsPage);
  const command = contributions.find((entry) => entry.registryType === registry.Command);
  assert.ok(page?.data.render);
  assert.equal(page.data.id, "agentic-patches-backend");
  assert.equal(command.data().id, "backend-settings");
});
