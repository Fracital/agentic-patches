import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import test from "node:test";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function createMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...headers };
      this.headersSent = true;
    },
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      this.writableEnded = true;
    },
    on() {},
    off() {},
    removeListener() {},
    getText() {
      return Buffer.concat(chunks).toString("utf8");
    },
    getJson() {
      return JSON.parse(this.getText());
    },
  };
}

function createFakeReq(url, bodyObj, headers = {}) {
  const bodyBuf = Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from([bodyBuf]);
  req.method = "POST";
  req.url = url;
  req.headers = { "content-type": "application/json", ...headers };
  return req;
}

async function withTempManager(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bare-variant-"));
  const home = path.join(root, "home");
  const cfgDir = path.join(root, "agentic-cfg");
  const stateDir = path.join(root, "agy-state");
  for (const d of [home, cfgDir, stateDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }
  const prevHome = process.env.HOME;
  const prevCfg = process.env.AGENTIC_CONFIG_DIR;
  const prevState = process.env.AGY_STATE_DIR;
  process.env.HOME = home;
  process.env.AGENTIC_CONFIG_DIR = cfgDir;
  process.env.AGY_STATE_DIR = stateDir;

  const manager = new AccountProxyManager({ stateDir });
  manager.saveAgenticConfig({
    mods: { personaMod: true },
    personaMod: {
      opencodeFreeModelsEnabled: true,
      opencodeEnabledModels: ["deepseek-v4.1-flash-free"],
    },
  });

  try {
    await fn({ manager, root });
  } finally {
    process.env.HOME = prevHome;
    if (prevCfg === undefined) delete process.env.AGENTIC_CONFIG_DIR;
    else process.env.AGENTIC_CONFIG_DIR = prevCfg;
    if (prevState === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevState;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("bare raw@opencode:deepseek-v4.1-flash-free routes to OpenCode handler and never hits native upstream", async () => {
  await withTempManager(async ({ manager }) => {
    let fetchedUrl = "";
    let fetchedBody = null;
    let nativeCalled = false;
    const origFetch = globalThis.fetch;
    const origChooseCandidates = manager.chooseCandidateOrder.bind(manager);

    globalThis.fetch = async (url, init = {}) => {
      fetchedUrl = String(url);
      try {
        fetchedBody = JSON.parse(String(init.body || "{}"));
      } catch {}
      return new Response(
        JSON.stringify({
          id: "chatcmpl-test",
          object: "chat.completion",
          model: "deepseek-v4.1-flash-free",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "hi from opencode" },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    manager.chooseCandidateOrder = () => {
      nativeCalled = true;
      return origChooseCandidates();
    };
    manager.getOpencodeProviderManager = () => ({
      getCatalogEntry: (id) => ({
        id,
        name: "DeepSeek V4.1 Flash Free",
        isFree: true,
        providerKey: "opencode",
        api: "https://opencode.ai/inference/openai/v1",
        npm: "@ai-sdk/openai-compatible",
      }),
      getCandidates: () => [{ id: "__opencode_public__", apiKey: "public", source: "public" }],
      markCooldown: () => {},
      recordUsage: () => {},
    });

    try {
      const payload = {
        model: "raw@opencode:deepseek-v4.1-flash-free",
        request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
      };
      const req = createFakeReq("/v1internal:generateContent", payload);
      const res = createMockRes();
      await manager.handleProxyRequest("https://cloudcode-pa.googleapis.com", req, res);

      assert.equal(nativeCalled, false, "native upstream candidate selection must not run for bare raw@opencode:*");
      assert.match(fetchedUrl, /opencode\.ai/i, "request should go to OpenCode upstream, never Google Cloud Code");
      assert.equal(fetchedBody?.model, "deepseek-v4.1-flash-free");
      assert.equal(res.statusCode, 200);
      assert.equal(manager.getDebugErrors().length, 0);
    } finally {
      globalThis.fetch = origFetch;
      manager.chooseCandidateOrder = origChooseCandidates;
    }
  });
});

test("bare raw@opencode:deepseek-v4.1-flash-free :countTokens is handled locally", async () => {
  await withTempManager(async ({ manager }) => {
    let nativeCalled = false;
    const origChoose = manager.chooseCandidateOrder.bind(manager);
    manager.chooseCandidateOrder = () => {
      nativeCalled = true;
      return origChoose();
    };
    try {
      const payload = {
        model: "raw@opencode:deepseek-v4.1-flash-free",
        contents: [{ role: "user", parts: [{ text: "count me please" }] }],
      };
      const req = createFakeReq("/v1internal:countTokens", payload);
      const res = createMockRes();
      await manager.handleProxyRequest("https://cloudcode-pa.googleapis.com", req, res);

      assert.equal(nativeCalled, false);
      assert.equal(res.statusCode, 200);
      const json = res.getJson();
      assert.ok(typeof json.totalTokens === "number" && json.totalTokens >= 1);
    } finally {
      manager.chooseCandidateOrder = origChoose;
    }
  });
});

test("unrouted provider variant never forwards to native Google upstream and never records provider=native", async () => {
  await withTempManager(async ({ manager }) => {
    let nativeCalled = false;
    const origChoose = manager.chooseCandidateOrder.bind(manager);
    manager.chooseCandidateOrder = () => {
      nativeCalled = true;
      return origChoose();
    };
    try {
      const payload = {
        model: "raw@unknownprov:mystery-model",
        request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
      };
      const req = createFakeReq("/v1internal:generateContent", payload);
      const res = createMockRes();
      await manager.handleProxyRequest("https://cloudcode-pa.googleapis.com", req, res);

      assert.equal(nativeCalled, false, "unrouted raw@unknownprov:* must never reach native Google upstream");
      assert.equal(res.statusCode, 400);
      const body = res.getJson();
      assert.equal(body?.error?.status, "INVALID_ARGUMENT");
      const errs = manager.getDebugErrors();
      assert.equal(errs.length, 1);
      assert.equal(errs[0].code, "UNROUTED_PROVIDER_VARIANT");
      assert.notEqual(errs[0].provider, "native");
      assert.notEqual(errs[0].backend, "native");
    } finally {
      manager.chooseCandidateOrder = origChoose;
    }
  });
});
