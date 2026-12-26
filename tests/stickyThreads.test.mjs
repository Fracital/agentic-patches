import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import {
  StickyThreadStore,
  aiStudioContents,
  appendVisibleHistory,
  createStickyThreadStore,
  projectAccountKey,
} from "../patches/bridge/stickyThreads.mjs";

/**
 * All COS config and state I/O happens under this disposable temporary home.
 * No tests consult or change the signed-in user's real COS configuration.
 */
function sandbox(t, { config = {}, customPaths = true } = {}) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-threads-test-"));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const dirs = {
    homeDir,
    project: path.join(homeDir, "projects", "alpha"),
    secondProject: path.join(homeDir, "projects", "beta"),
    siblingProject: path.join(homeDir, "projects", "alpha-sibling"),
    cosConfigFile: path.join(homeDir, customPaths ? "custom-cos" : ".config/chat-on-steroids", "config.json"),
    stateDir: path.join(homeDir, customPaths ? "custom-persistent-state" : ".local/state/agentic-patches/sticky-threads"),
  };
  for (const folder of [dirs.project, dirs.secondProject, dirs.siblingProject,
    path.dirname(dirs.cosConfigFile)]) {
    fs.mkdirSync(folder, { recursive: true });
  }
  fs.writeFileSync(dirs.cosConfigFile, JSON.stringify({ roots: [], ...config }, null, 2) + "\n", { mode: 0o600 });
  dirs.store = createStickyThreadStore(dirs);
  return dirs;
}

function stateFiles(stateDir) {
  if (!fs.existsSync(stateDir)) return [];
  const results = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile() && entry.name.endsWith(".json")) results.push(target);
    }
  };
  visit(stateDir);
  return results.sort();
}

function onlyStateFile(stateDir) {
  const files = stateFiles(stateDir);
  assert.equal(files.length, 1, "this fixture should have exactly one stored account");
  return files[0];
}

test("resolves the longest registered COS root, canonicalizing symlink paths", (t) => {
  const env = sandbox(t);
  const nestedRoot = path.join(env.project, "packages", "nested");
  const nestedFolder = path.join(nestedRoot, "src");
  fs.mkdirSync(nestedFolder, { recursive: true });
  const alias = path.join(env.homeDir, "nested-alias");
  fs.symlinkSync(nestedFolder, alias);
  fs.writeFileSync(env.cosConfigFile, JSON.stringify({
    roots: [
      { name: "Main workspace", path: env.project },
      { name: "Missing stale root", path: path.join(env.homeDir, "removed-project") },
      { name: "Nested COS workspace", path: nestedRoot },
    ],
    unrelatedSetting: { kept: true },
  }));

  const root = env.store.resolveProject(alias);
  assert.deepEqual(root, {
    name: "Nested COS workspace",
    path: fs.realpathSync(nestedRoot),
    directory: fs.realpathSync(nestedFolder),
    cosBound: true,
  });
  const main = env.store.resolveProject(env.project);
  assert.equal(main.name, "Main workspace");
  assert.equal(main.path, fs.realpathSync(env.project));
  assert.equal(main.cosBound, true);
});

test("registered COS roots use path boundaries, not arbitrary string prefixes", (t) => {
  const env = sandbox(t, {
    config: { roots: [{ name: "Alpha", path: undefined }] },
  });
  fs.writeFileSync(env.cosConfigFile, JSON.stringify({
    roots: [{ name: "Alpha", path: env.project }],
  }));

  const outside = env.store.resolveProject(env.siblingProject);
  assert.equal(outside.cosBound, false);
  assert.equal(outside.path, fs.realpathSync(env.siblingProject));
  assert.equal(outside.name, "alpha-sibling");
  assert.equal(env.store.resolveProject(env.secondProject).cosBound, false);
});

test("unregistered projects resolve to themselves and reject invalid paths", (t) => {
  const env = sandbox(t);
  const project = env.store.resolveProject(env.secondProject);
  assert.deepEqual(project, {
    name: "beta",
    path: fs.realpathSync(env.secondProject),
    directory: fs.realpathSync(env.secondProject),
    cosBound: false,
  });
  assert.throws(() => env.store.resolveProject(""), /Project folder is required/);
  assert.throws(() => env.store.resolveProject(path.join(env.homeDir, "missing")), /ENOENT/);
  assert.throws(() => env.store.resolveProject(env.cosConfigFile), /must be a directory/);
});

test("subdirectories share their registered project but different roots remain isolated", (t) => {
  const env = sandbox(t);
  const child = path.join(env.project, "apps", "frontend");
  fs.mkdirSync(child, { recursive: true });
  fs.writeFileSync(env.cosConfigFile, JSON.stringify({
    roots: [
      { name: "Alpha", path: env.project },
      { name: "Beta", path: env.secondProject },
    ],
  }));

  env.store.save(child, "chatgpt", "account-a", { conversationId: "alpha-chat" });
  env.store.save(env.secondProject, "chatgpt", "account-a", { conversationId: "beta-chat" });
  assert.equal(env.store.read(env.project, "chatgpt", "account-a").thread.conversationId, "alpha-chat");
  assert.equal(env.store.read(child, "chatgpt", "account-a").thread.conversationId, "alpha-chat");
  assert.equal(env.store.read(env.secondProject, "chatgpt", "account-a").thread.conversationId, "beta-chat");
  const states = stateFiles(env.stateDir).map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  assert.equal(states.length, 2);
  assert.deepEqual(
    new Set(states.map((state) => state.project)),
    new Set([fs.realpathSync(env.project), fs.realpathSync(env.secondProject)]),
  );
});

test("provider/account slots persist across store instances and retain partial fields", (t) => {
  const env = sandbox(t);
  const accountA = " Person@Example.COM ";
  const accountB = "other@example.com";
  env.store.save(env.project, "chatgpt", accountA, {
    conversationId: "conversation-1", parentMessageId: "parent-1", model: "gpt-6",
  });
  env.store.save(env.project, "chatgpt", accountB, { conversationId: "conversation-2" });
  env.store.save(env.project, "claude", accountA, { sessionId: "claude-session" });
  env.store.save(env.project, "aistudio", accountA, {
    sessionId: "aistudio-session", history: [{ role: "user", text: "Hello" }],
  });
  env.store.save(env.project, "opencode", accountA, { sessionId: "opencode-session" });
  env.store.save(env.project, "goal", accountA, { sessionId: "goal-session" });
  env.store.save(env.project, "antigravity", accountA, { sessionId: "agy-session" });

  const independent = new StickyThreadStore(env);
  independent.save(env.project, "chatgpt", "person@example.com", { model: "gpt-6-thinking" });
  const a = independent.read(env.project, "chatgpt", accountA);
  const b = independent.read(env.project, "chatgpt", accountB);
  assert.equal(a.thread.conversationId, "conversation-1");
  assert.equal(a.thread.parentMessageId, "parent-1");
  assert.equal(a.thread.model, "gpt-6-thinking");
  assert.equal(b.thread.conversationId, "conversation-2");
  assert.equal(independent.read(env.project, "claude", accountA).thread.sessionId, "claude-session");
  assert.equal(independent.read(env.project, "aistudio", accountA).thread.sessionId, "aistudio-session");
  assert.equal(independent.read(env.project, "opencode", accountA).thread.sessionId, "opencode-session");
  assert.equal(independent.read(env.project, "goal", accountA).thread.sessionId, "goal-session");
  assert.equal(independent.read(env.project, "antigravity", accountA).thread.sessionId, "agy-session");
  const status = independent.status(env.project);
  assert.equal(status.providers.chatgpt.length, 2);
  assert.equal(status.providers.claude.length, 1);
  assert.equal(status.providers.aistudio[0].historyTurns, 1);
  assert.ok(/\d{4}-\d{2}-\d{2}T/.test(status.providers.chatgpt[0].updatedAt));
});

test("simultaneous multi-process provider/account updates retain every independent slot", async (t) => {
  const env = sandbox(t);
  const moduleUrl = new URL("../patches/bridge/stickyThreads.mjs", import.meta.url).href;
  const source = `
    import { StickyThreadStore } from ${JSON.stringify(moduleUrl)};
    const [homeDir, cosConfigFile, stateDir, folder, provider, account, prefix] = process.argv.slice(1);
    const store = new StickyThreadStore({ homeDir, cosConfigFile, stateDir });
    for (let index = 0; index < 35; index++) {
      store.save(folder, provider, account, { sessionId: prefix + index, model: "model-" + index });
    }
  `;
  const workers = [
    ["chatgpt", "account-one", "cg-one-"],
    ["chatgpt", "account-two", "cg-two-"],
    ["aistudio", "account-one", "studio-"],
    ["opencode", "account-one", "code-"],
    ["claude", "account-one", "claude-"],
  ];
  const run = promisify(execFile);
  await Promise.all(workers.map(async ([provider, account, prefix]) => {
    await run(process.execPath, [
      "--input-type=module", "--eval", source,
      env.homeDir, env.cosConfigFile, env.stateDir, env.project, provider, account, prefix,
    ], { timeout: 10_000 });
  }));
  const freshStore = new StickyThreadStore(env);
  for (const [provider, account, prefix] of workers) {
    assert.equal(freshStore.read(env.project, provider, account).thread.sessionId, prefix + "34");
  }
  assert.equal(freshStore.status(env.project).providers.chatgpt.length, 2);
  assert.equal(stateFiles(env.stateDir).length, workers.length);
});

test("account identities are normalized, hashed, and not stored in the JSON file", (t) => {
  const env = sandbox(t);
  assert.equal(projectAccountKey(" USER@example.com "), projectAccountKey("user@EXAMPLE.com"));
  assert.equal(projectAccountKey("  "), projectAccountKey("default"));
  assert.notEqual(projectAccountKey("a@example.com"), projectAccountKey("b@example.com"));
  assert.match(projectAccountKey("a@example.com"), /^[a-f0-9]{24}$/);
  env.store.save(env.project, "chatgpt", "test-account-id-do-not-store", { sessionId: "safe-session" });
  const filePath = onlyStateFile(env.stateDir);
  const project = env.store.resolveProject(env.project);
  const state = JSON.parse(fs.readFileSync(filePath, "utf8"));
  assert.equal(state.version, 1);
  assert.equal(state.project, project.path);
  assert.equal(state.provider, "chatgpt");
  assert.equal(state.entry.sessionId, "safe-session");
  assert.ok(!fs.readFileSync(filePath, "utf8").includes("test-account-id-do-not-store"));
  assert.equal(path.basename(filePath), projectAccountKey("test-account-id-do-not-store") + ".json");
  assert.ok(filePath.includes(crypto.createHash("sha256").update(project.path).digest("hex")));
});

test("provider slots reject invalid provider names and oversized IDs", async (t) => {
  const env = sandbox(t);
  assert.throws(() => env.store.read(env.project, "not-a-provider"), /Unknown sticky thread provider/);
  assert.throws(() => env.store.save(env.project, "not-a-provider", "account"), /Unknown sticky thread provider/);
  await assert.rejects(env.store.withLock(env.project, "not-a-provider", async () => {}),
    /Unknown sticky thread provider/);
  assert.throws(() => env.store.save(env.project, "chatgpt", "account", {
    conversationId: "x".repeat(201),
  }), /Invalid project thread conversationId/);
  assert.throws(() => env.store.save(env.project, "opencode", "account", {
    sessionId: 12345,
  }), /Invalid project thread sessionId/);
  assert.equal(fs.existsSync(env.stateDir), false);
});

test("clear removes only a selected provider/account slot and leaves other state intact", (t) => {
  const env = sandbox(t);
  env.store.save(env.project, "chatgpt", "one", { sessionId: "one" });
  env.store.save(env.project, "chatgpt", "two", { sessionId: "two" });
  env.store.save(env.project, "aistudio", "one", { sessionId: "studio" });
  assert.equal(env.store.clear(env.project, "chatgpt", "one"), true);
  assert.equal(env.store.clear(env.project, "chatgpt", "one"), false);
  assert.equal(env.store.read(env.project, "chatgpt", "one").thread, null);
  assert.equal(env.store.read(env.project, "chatgpt", "two").thread.sessionId, "two");
  assert.equal(env.store.read(env.project, "aistudio", "one").thread.sessionId, "studio");
  assert.equal(env.store.clear(env.secondProject, "chatgpt", "one"), false);
});

test("save whitelists persistent fields instead of serializing caller-supplied credentials", (t) => {
  const env = sandbox(t);
  env.store.save(env.project, "chatgpt", "account", {
    sessionId: "public-session-id",
    model: "gpt-6",
    rawAuth: "synthetic-private-value",
    accessToken: "synthetic-private-value",
    apiKey: "synthetic-private-value",
    arbitraryObject: { text: "synthetic-private-value" },
  });
  const { thread } = env.store.read(env.project, "chatgpt", "account");
  assert.equal(thread.sessionId, "public-session-id");
  assert.equal(thread.model, "gpt-6");
  assert.equal(Object.hasOwn(thread, "accessToken"), false);
  assert.equal(Object.hasOwn(thread, "rawAuth"), false);
  assert.equal(Object.hasOwn(thread, "apiKey"), false);
  assert.equal(Object.hasOwn(thread, "arbitraryObject"), false);
  assert.ok(!fs.readFileSync(onlyStateFile(env.stateDir), "utf8").includes("synthetic-private-value"));
});

test("appendVisibleHistory strictly bounds turns, bytes and valid visible roles", () => {
  const prior = Array.from({ length: 100 }, (_, i) => ({
    role: i % 2 ? "model" : "user",
    text: "x".repeat(3_000),
  }));
  prior.push({ role: "system", text: "must never reach a model" });
  prior.push({ role: "tool", text: "must not reach the API" });
  prior.push({ role: "model", text: 1234 });
  const result = appendVisibleHistory(prior, "p".repeat(99_000), "r".repeat(99_000));
  const chars = result.reduce((total, entry) => total + entry.text.length, 0);
  assert.ok(result.length <= 30);
  assert.ok(chars <= 48_000);
  assert.ok(result.every((entry) => ["user", "model"].includes(entry.role) && entry.text.length <= 16_000));
  assert.deepEqual(result.slice(-2).map((entry) => entry.role), ["user", "model"]);
  assert.equal(result.at(-1).text.length, 16_000);
  assert.equal(result.at(-2).text.length, 16_000);
  assert.equal(prior[0].text.length, 3_000, "caller history must not be mutated");
});

test("AI Studio conversion uses role and parts structure from bounded visible history", () => {
  const history = appendVisibleHistory([], "Question", "Answer");
  const snapshot = structuredClone(history);
  const contents = aiStudioContents(history, "Follow-up");
  assert.deepEqual(contents, [
    { role: "user", parts: [{ text: "Question" }] },
    { role: "model", parts: [{ text: "Answer" }] },
    { role: "user", parts: [{ text: "Follow-up" }] },
  ]);
  assert.deepEqual(history, snapshot);
  const cleaned = aiStudioContents([{ role: "system", text: "private" },
    { role: "model", text: "m".repeat(20_000) }], "hi");
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].parts[0].text.length, 16_000);
  assert.equal(cleaned[1].parts[0].text, "hi");
});

test("AI Studio conversion itself enforces bounded history when caller passes raw turns", () => {
  const raw = Array.from({ length: 100 }, (_, i) => ({
    role: i % 2 ? "model" : "user", text: "h".repeat(5_000),
  }));
  const contents = aiStudioContents(raw, "new prompt");
  const chars = contents.reduce((sum, entry) => sum + entry.parts[0].text.length, 0);
  assert.ok(contents.length <= 31, "AI Studio content history should keep at most 30 past turns");
  assert.ok(chars <= 48_000 + "new prompt".length,
    "AI Studio input must enforce a 48K history budget even with unnormalized input");
});

test("atomic state writes create private state directory and file with no temporary leftovers", (t) => {
  const env = sandbox(t);
  env.store.save(env.project, "chatgpt", "one", { sessionId: "first" });
  const filePath = onlyStateFile(env.stateDir);
  const project = env.store.resolveProject(env.project);
  if (process.platform !== "win32") assert.equal(fs.statSync(env.stateDir).mode & 0o777, 0o700);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.dirname(filePath)).mode & 0o777, 0o700);
  if (process.platform !== "win32") assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
  env.store.save(env.project, "chatgpt", "one", { sessionId: "second" });
  assert.equal(env.store.read(env.project, "chatgpt", "one").thread.sessionId, "second");
  if (process.platform !== "win32") assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(filePath, "utf8")).project, project.path);
  assert.deepEqual(stateFiles(env.stateDir), [filePath]);
  assert.ok(!fs.readdirSync(path.dirname(filePath)).some((name) => name.endsWith(".tmp")));
});

test("failed atomic rename preserves previously committed JSON and removes temp files", (t) => {
  const env = sandbox(t);
  env.store.save(env.project, "chatgpt", "one", { sessionId: "stable" });
  const filePath = onlyStateFile(env.stateDir);
  const previousBytes = fs.readFileSync(filePath, "utf8");
  const originalRename = fs.renameSync;
  fs.renameSync = (...args) => {
    if (args[1] === filePath) throw Object.assign(new Error("simulated failed rename"), { code: "EIO" });
    return originalRename(...args);
  };
  try {
    assert.throws(() => env.store.save(env.project, "chatgpt", "one", {
      sessionId: "uncommitted",
    }), /simulated failed rename/);
  } finally {
    fs.renameSync = originalRename;
  }
  assert.equal(fs.readFileSync(filePath, "utf8"), previousBytes);
  assert.equal(env.store.read(env.project, "chatgpt", "one").thread.sessionId, "stable");
  assert.deepEqual(stateFiles(env.stateDir), [filePath]);
  assert.ok(!fs.readdirSync(path.dirname(filePath)).some((name) => name.endsWith(".tmp")));
});

test("explicit COS bind preserves existing settings, registers once and disambiguates name", (t) => {
  const env = sandbox(t, {
    config: {
      roots: [{ name: "Alpha", path: envlessPlaceholder() }],
      ui: { language: "en", userPreference: { enabled: true } },
      goal: { enabled: true, model: "some-model" },
      untouched: [1, 2, { x: 3 }],
    },
  });
  const untouchedRoot = path.join(env.homeDir, "projects", "existing");
  fs.mkdirSync(untouchedRoot, { recursive: true });
  const originalConfig = JSON.parse(fs.readFileSync(env.cosConfigFile, "utf8"));
  originalConfig.roots[0].path = untouchedRoot;
  fs.writeFileSync(env.cosConfigFile, JSON.stringify(originalConfig, null, 2) + "\n");
  const originalBytes = fs.readFileSync(env.cosConfigFile, "utf8");

  assert.equal(env.store.bind(env.project).cosBound, false);
  assert.equal(fs.readFileSync(env.cosConfigFile, "utf8"), originalBytes);
  const bound = env.store.bind(env.project, { registerCosRoot: true, name: "Alpha" });
  assert.equal(bound.cosBound, true);
  assert.equal(bound.name, "alpha-2");
  assert.equal(bound.path, fs.realpathSync(env.project));
  const modified = JSON.parse(fs.readFileSync(env.cosConfigFile, "utf8"));
  assert.deepEqual(modified.roots, [
    { name: "Alpha", path: untouchedRoot },
    { name: "alpha-2", path: fs.realpathSync(env.project) },
  ]);
  for (const key of ["ui", "goal", "untouched"]) {
    assert.deepEqual(modified[key], originalConfig[key]);
  }
  const afterBind = fs.readFileSync(env.cosConfigFile, "utf8");
  assert.equal(env.store.bind(env.project, { registerCosRoot: true, name: "Again" }).name, "alpha-2");
  assert.equal(fs.readFileSync(env.cosConfigFile, "utf8"), afterBind);
  if (process.platform !== "win32") assert.equal(fs.statSync(env.cosConfigFile).mode & 0o777, 0o600);
});

function envlessPlaceholder() {
  return "/not-a-real-root-for-sticky-threads-test";
}

test("explicit bind fails safely for missing or corrupt COS config, without inventing settings", (t) => {
  const env = sandbox(t);
  fs.writeFileSync(env.cosConfigFile, "{not-json");
  assert.equal(env.store.resolveProject(env.project).cosBound, false);
  assert.throws(() => env.store.bind(env.project, { registerCosRoot: true }), /configuration could not be read/);
  assert.equal(fs.readFileSync(env.cosConfigFile, "utf8"), "{not-json");
  fs.writeFileSync(env.cosConfigFile, JSON.stringify({ roots: "not an array", ui: { safe: true } }));
  assert.throws(() => env.store.bind(env.project, { registerCosRoot: true }), /roots configuration is missing/);
});

test("same-provider concurrent lock rejects the competing caller and releases lock", async (t) => {
  const env = sandbox(t);
  let signalReady;
  let releaseFirst;
  const ready = new Promise((resolve) => { signalReady = resolve; });
  const held = env.store.withLock(env.project, "chatgpt", async (project) => {
    assert.equal(project.path, fs.realpathSync(env.project));
    signalReady();
    await new Promise((resolve) => { releaseFirst = resolve; });
  });
  await ready;
  try {
    const locks = fs.readdirSync(env.stateDir).filter((name) => name.endsWith(".lock"));
    assert.equal(locks.length, 1);
    if (process.platform !== "win32") assert.equal(fs.statSync(path.join(env.stateDir, locks[0])).mode & 0o777, 0o600);
    await assert.rejects(env.store.withLock(env.project, "chatgpt", async () => {}),
      /already in use/);
    await env.store.withLock(env.project, "claude", async () => {
      assert.equal(fs.readdirSync(env.stateDir).filter((name) => name.endsWith(".lock")).length, 2);
    });
  } finally {
    releaseFirst();
    await held;
  }
  assert.equal(fs.readdirSync(env.stateDir).filter((name) => name.endsWith(".lock")).length, 0);
  await env.store.withLock(env.project, "chatgpt", async () => {});
});

test("stale lock can be recovered while a fresh lock remains protected", async (t) => {
  const env = sandbox(t);
  const project = env.store.resolveProject(env.project);
  fs.mkdirSync(env.stateDir, { recursive: true });
  const lockFile = path.join(env.stateDir,
    crypto.createHash("sha256").update(project.path).digest("hex") + ".opencode.lock");
  fs.writeFileSync(lockFile, "pretend-old-pid", { mode: 0o600 });
  const staleAt = new Date(Date.now() - 9 * 60_000);
  fs.utimesSync(lockFile, staleAt, staleAt);
  let entered = false;
  await env.store.withLock(env.project, "opencode", async () => {
    entered = true;
    assert.ok(fs.existsSync(lockFile));
  });
  assert.equal(entered, true);
  assert.equal(fs.existsSync(lockFile), false);
});

test("custom COS config and custom state directory override synthetic home defaults", (t) => {
  const env = sandbox(t);
  const defaultConfig = path.join(env.homeDir, ".config", "chat-on-steroids", "config.json");
  fs.mkdirSync(path.dirname(defaultConfig), { recursive: true });
  fs.writeFileSync(defaultConfig, JSON.stringify({
    roots: [{ name: "Wrong home config", path: env.secondProject }],
  }));
  fs.writeFileSync(env.cosConfigFile, JSON.stringify({
    roots: [{ name: "Custom config", path: env.project }],
  }));
  const store = new StickyThreadStore({
    homeDir: env.homeDir,
    cosConfigFile: env.cosConfigFile,
    stateDir: env.stateDir,
  });
  assert.equal(store.resolveProject(env.project).name, "Custom config");
  assert.equal(store.resolveProject(env.secondProject).cosBound, false);
  store.save(env.project, "chatgpt", "one", { conversationId: "saved-under-custom-state" });
  assert.equal(stateFiles(env.stateDir).length, 1);
  assert.equal(fs.existsSync(path.join(env.homeDir, ".local", "state", "agentic-patches", "sticky-threads")), false);
  assert.equal(JSON.parse(fs.readFileSync(defaultConfig, "utf8")).roots[0].name, "Wrong home config");
});

test("synthetic homeDir defaults use its own .config and .local paths", (t) => {
  const env = sandbox(t, { customPaths: false });
  fs.writeFileSync(env.cosConfigFile, JSON.stringify({
    roots: [{ name: "Synthetic home", path: env.project }],
  }));
  const store = new StickyThreadStore({ homeDir: env.homeDir });
  assert.equal(store.configFile, env.cosConfigFile);
  assert.equal(store.stateDir, env.stateDir);
  assert.equal(store.resolveProject(env.project).name, "Synthetic home");
  store.save(env.project, "aistudio", "one", { history: [{ role: "model", text: "result" }] });
  assert.equal(store.read(env.project, "aistudio", "one").thread.history.length, 1);
});
