import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(ROOT, "patches", "antigravity", "accountProxy.js");

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  SYSTEM_PROMPT_PROVIDERS,
  loadSystemPromptsStore,
  saveSystemPromptsStore,
  syncProviderBuiltinLines,
  applySystemPromptOverrides,
  applySystemPromptOverridesToGeminiBody,
  mutateSystemPromptsStore,
} = require(ACCOUNT_PROXY_PATH);

function makeTempStorePath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-system-prompts-test-"));
  return {
    dir,
    storePath: path.join(dir, "system-prompts.json"),
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    text() {
      return Buffer.concat(chunks).toString("utf8");
    },
    json() {
      return JSON.parse(this.text());
    },
  };
}

function makeMockReq(method, url, bodyObj = null) {
  const buf =
    bodyObj == null
      ? Buffer.alloc(0)
      : typeof bodyObj === "string"
        ? Buffer.from(bodyObj, "utf8")
        : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = bodyObj == null ? {} : { "content-type": "application/json" };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

test("store persists with mode 0600 and supports setLine, disableLine, appendLine, removeAppended, resetLine, resetProvider, resetAll", () => {
  const { storePath, cleanup } = makeTempStorePath();
  try {
    const builtin = ["Line zero", "Line one", "Line two", "Line three"].join("\n");
    // Initial live pass captures built-in lines and persists to disk.
    const unchanged = applySystemPromptOverrides("gemini", builtin, { storePath });
    assert.equal(unchanged, builtin);
    assert.equal(fs.existsSync(storePath), true);
    const stat = fs.statSync(storePath);
    if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o600);

    const store = loadSystemPromptsStore(storePath);
    assert.deepEqual(store.providers.gemini.builtinLines, ["Line zero", "Line one", "Line two", "Line three"]);
    assert.ok(store.providers.gemini.builtinHash.length === 64);

    // 1. setLine (override)
    let res = mutateSystemPromptsStore(store, {
      action: "setLine",
      provider: "gemini",
      lineIndex: 1,
      text: "Custom line one",
    });
    assert.equal(res.ok, true);

    // 2. disableLine
    res = mutateSystemPromptsStore(store, {
      action: "disableLine",
      provider: "gemini",
      lineIndex: 2,
      disabled: true,
    });
    assert.equal(res.ok, true);

    // 3. appendLine
    res = mutateSystemPromptsStore(store, {
      action: "appendLine",
      provider: "gemini",
      text: "Appended rule A",
    });
    assert.equal(res.ok, true);
    res = mutateSystemPromptsStore(store, {
      action: "appendLine",
      provider: "gemini",
      text: "Appended rule B",
    });
    assert.equal(res.ok, true);
    saveSystemPromptsStore(store, storePath);

    const applied = applySystemPromptOverrides("gemini", builtin, { storePath });
    assert.equal(
      applied,
      ["Line zero", "Custom line one", "Line three", "Appended rule A", "Appended rule B"].join("\n")
    );

    // 4. removeAppended by id
    const appIdA = store.providers.gemini.appended[0].id;
    res = mutateSystemPromptsStore(store, {
      action: "removeAppended",
      provider: "gemini",
      id: appIdA,
    });
    assert.equal(res.ok, true);
    assert.equal(store.providers.gemini.appended.length, 1);
    assert.equal(store.providers.gemini.appended[0].text, "Appended rule B");

    // 5. resetLine
    res = mutateSystemPromptsStore(store, {
      action: "resetLine",
      provider: "gemini",
      lineIndex: 1,
    });
    assert.equal(res.ok, true);
    saveSystemPromptsStore(store, storePath);

    const afterResetLine = applySystemPromptOverrides("gemini", builtin, { storePath });
    assert.equal(afterResetLine, ["Line zero", "Line one", "Line three", "Appended rule B"].join("\n"));

    // Add an override on claude too so we can test resetProvider vs resetAll
    syncProviderBuiltinLines(store, "claude", "Claude A\nClaude B");
    mutateSystemPromptsStore(store, { action: "setLine", provider: "claude", lineIndex: 0, text: "Claude Custom" });
    saveSystemPromptsStore(store, storePath);

    // 6. resetProvider (only clears gemini, keeps claude)
    res = mutateSystemPromptsStore(store, { action: "resetProvider", provider: "gemini" });
    assert.equal(res.ok, true);
    saveSystemPromptsStore(store, storePath);
    assert.equal(applySystemPromptOverrides("gemini", builtin, { storePath }), builtin);
    assert.equal(applySystemPromptOverrides("claude", "Claude A\nClaude B", { storePath }), "Claude Custom\nClaude B");

    // 7. resetAll (clears claude as well, preserves builtinLines)
    res = mutateSystemPromptsStore(store, { action: "resetAll" });
    assert.equal(res.ok, true);
    saveSystemPromptsStore(store, storePath);
    assert.equal(applySystemPromptOverrides("claude", "Claude A\nClaude B", { storePath }), "Claude A\nClaude B");
    const reloaded = loadSystemPromptsStore(storePath);
    assert.deepEqual(reloaded.providers.claude.builtinLines, ["Claude A", "Claude B"]);
    assert.equal(reloaded.providers.claude.overrides.length, 0);
  } finally {
    cleanup();
  }
});

test("auto-reanchor preserves overrides and disabled lines when upstream built-in lines shift", () => {
  const { storePath, cleanup } = makeTempStorePath();
  try {
    const v1 = [
      "# Harness",
      "- Rule alpha",
      "- Rule beta",
      "- Rule gamma",
      "# Footer",
    ].join("\n");

    applySystemPromptOverrides("minimax", v1, { storePath });
    const store = loadSystemPromptsStore(storePath);

    // Override "- Rule beta" (index 2) and disable "- Rule gamma" (index 3)
    mutateSystemPromptsStore(store, {
      action: "setLine",
      provider: "minimax",
      lineIndex: 2,
      text: "- Rule beta (custom)",
    });
    mutateSystemPromptsStore(store, {
      action: "disableLine",
      provider: "minimax",
      lineIndex: 3,
      disabled: true,
    });
    mutateSystemPromptsStore(store, {
      action: "appendLine",
      provider: "minimax",
      text: "- Extra user rule",
    });
    saveSystemPromptsStore(store, storePath);

    // Upstream adds 2 new lines at the top and 1 line in the middle.
    const v2 = [
      "# Upstream Banner",
      "- New upstream header rule",
      "# Harness",
      "- Rule alpha",
      "- New upstream middle rule",
      "-   Rule   beta  ",
      "- Rule gamma",
      "# Footer",
    ].join("\n");

    const out = applySystemPromptOverrides("minimax", v2, { storePath });
    assert.equal(
      out,
      [
        "# Upstream Banner",
        "- New upstream header rule",
        "# Harness",
        "- Rule alpha",
        "- New upstream middle rule",
        "- Rule beta (custom)",
        "# Footer",
        "- Extra user rule",
      ].join("\n")
    );

    const updated = loadSystemPromptsStore(storePath);
    assert.equal(updated.providers.minimax.builtinLines.length, 8);
    const betaOv = updated.providers.minimax.overrides.find((o) => !o.disabled);
    const gammaOv = updated.providers.minimax.overrides.find((o) => o.disabled);
    assert.equal(betaOv.lineIndex, 5);
    assert.equal(gammaOv.lineIndex, 6);
  } finally {
    cleanup();
  }
});

test("auto-reanchor falls back to lineIndex only on unambiguous in-place edits and does not clobber shifted lines on deletion", () => {
  const { storePath, cleanup } = makeTempStorePath();
  try {
    const v1 = ["A", "B", "C", "D"].join("\n");
    applySystemPromptOverrides("kali", v1, { storePath });
    const store = loadSystemPromptsStore(storePath);
    mutateSystemPromptsStore(store, {
      action: "setLine",
      provider: "kali",
      lineIndex: 2,
      text: "C_CUSTOM",
    });
    saveSystemPromptsStore(store, storePath);

    // Case 1: In-place edit of line 2 ("C" -> "C_UPSTREAM_EDITED"), same length -> unambiguous fallback.
    const v2InPlace = ["A", "B", "C_UPSTREAM_EDITED", "D"].join("\n");
    const outInPlace = applySystemPromptOverrides("kali", v2InPlace, { storePath });
    assert.equal(outInPlace, ["A", "B", "C_CUSTOM", "D"].join("\n"));

    // Case 2: Now line 2 is deleted ("D" shifts into index 2). Must NOT clobber "D"!
    const v3Deleted = ["A", "B", "D"].join("\n");
    const outDeleted = applySystemPromptOverrides("kali", v3Deleted, { storePath });
    assert.equal(outDeleted, ["A", "B", "D"].join("\n"));
    const afterDelete = loadSystemPromptsStore(storePath);
    assert.equal(afterDelete.providers.kali.overrides[0].lineIndex, -1);
  } finally {
    cleanup();
  }
});

test("HTTP API GET and POST /_agy/system-prompts handle all 4 providers and actions", async () => {
  const { storePath, cleanup } = makeTempStorePath();
  try {
    const mgr = new AccountProxyManager();
    mgr.systemPromptsPath = storePath;

    // OPTIONS preflight
    const optRes = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("OPTIONS", "/_agy/system-prompts"), optRes);
    assert.equal(optRes.statusCode, 204);
    assert.equal(optRes.headers["Access-Control-Allow-Origin"], "*");

    // GET returns all 4 providers with built-in defaults loaded for minimax
    const getRes = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/system-prompts"), getRes);
    assert.equal(getRes.statusCode, 200);
    const getBody = getRes.json();
    assert.equal(getBody.ok, true);
    for (const p of SYSTEM_PROMPT_PROVIDERS) {
      assert.ok(getBody.providers[p], `missing provider ${p}`);
      assert.ok(Array.isArray(getBody.providers[p].builtinLines));
      assert.ok(Array.isArray(getBody.providers[p].effectiveLines));
      assert.ok(Array.isArray(getBody.providers[p].resolvedLines));
      assert.equal(typeof getBody.providers[p].builtinHash, "string");
      assert.equal(typeof getBody.providers[p].overrideCount, "number");
    }
    assert.ok(getBody.providers.minimax.builtinLines.length > 0);

    // POST setLine on minimax
    const setRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", {
        action: "setLine",
        provider: "minimax",
        lineIndex: 0,
        text: "# Custom Harness",
      }),
      setRes
    );
    assert.equal(setRes.statusCode, 200);
    const setBody = setRes.json();
    assert.equal(setBody.ok, true);
    assert.equal(setBody.providers.minimax.overrideCount, 1);
    assert.equal(setBody.providers.minimax.effectiveLines[0].effective, "# Custom Harness");
    assert.equal(setBody.providers.minimax.effectiveLines[0].modified, true);

    // POST disableLine on minimax line 1
    const disRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", {
        action: "disableLine",
        provider: "minimax",
        lineIndex: 1,
        disabled: true,
      }),
      disRes
    );
    assert.equal(disRes.statusCode, 200);
    assert.equal(disRes.json().providers.minimax.effectiveLines[1].disabled, true);

    // POST appendLine on minimax
    const appRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", {
        action: "appendLine",
        provider: "minimax",
        text: "- Always verify",
      }),
      appRes
    );
    assert.equal(appRes.statusCode, 200);
    const appBody = appRes.json();
    assert.equal(appBody.providers.minimax.overrideCount, 3);
    assert.equal(appBody.providers.minimax.resolvedLines.at(-1), "- Always verify");
    const appId = appBody.providers.minimax.appended[0].id;

    // POST removeAppended
    const remRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", {
        action: "removeAppended",
        provider: "minimax",
        id: appId,
      }),
      remRes
    );
    assert.equal(remRes.statusCode, 200);
    assert.equal(remRes.json().providers.minimax.appended.length, 0);

    // POST resetLine
    const rstLineRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", {
        action: "resetLine",
        provider: "minimax",
        lineIndex: 0,
      }),
      rstLineRes
    );
    assert.equal(rstLineRes.statusCode, 200);
    assert.equal(rstLineRes.json().providers.minimax.overrideCount, 1);

    // POST resetProvider
    const rstProvRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", {
        action: "resetProvider",
        provider: "minimax",
      }),
      rstProvRes
    );
    assert.equal(rstProvRes.statusCode, 200);
    assert.equal(rstProvRes.json().providers.minimax.overrideCount, 0);

    // Validation errors return 400
    const badRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/system-prompts", { action: "unknownAction", provider: "minimax" }),
      badRes
    );
    assert.equal(badRes.statusCode, 400);
    assert.equal(badRes.json().ok, false);
  } finally {
    cleanup();
  }
});

test("applySystemPromptOverridesToGeminiBody rewrites systemInstruction on outgoing Gemini requests", () => {
  const { storePath, cleanup } = makeTempStorePath();
  try {
    const payload = {
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: {
          parts: [{ text: "Gemini line 1\nGemini line 2" }],
        },
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
      },
    };
    const buf = Buffer.from(JSON.stringify(payload), "utf8");
    // First pass captures built-in lines with no changes.
    const pass1 = applySystemPromptOverridesToGeminiBody("gemini", buf, { storePath });
    assert.equal(pass1.changed, false);

    const store = loadSystemPromptsStore(storePath);
    mutateSystemPromptsStore(store, {
      action: "setLine",
      provider: "gemini",
      lineIndex: 1,
      text: "Gemini line 2 (overridden)",
    });
    saveSystemPromptsStore(store, storePath);

    const pass2 = applySystemPromptOverridesToGeminiBody("gemini", buf, { storePath });
    assert.equal(pass2.changed, true);
    const rewritten = JSON.parse(pass2.body.toString("utf8"));
    assert.equal(rewritten.request.systemInstruction.parts[0].text, "Gemini line 1\nGemini line 2 (overridden)");
  } finally {
    cleanup();
  }
});

test("MiniMax multi-account loop includes 405 in skipWriteOnStatus when not last and handles wafBlocked cleanly", () => {
  const src = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
  assert.match(
    src,
    /skipWriteOnStatus:\s*!isLast\s*\?\s*\[429,\s*401,\s*405\]\s*:\s*acct\.authMode\s*===\s*"oauth"\s*\?\s*\[429,\s*401\]\s*:\s*\[\]/
  );
  assert.match(src, /skipWriteOnStatus:\s*isLast\s*\?\s*\[\]\s*:\s*\[429,\s*401,\s*405\]/);
  assert.match(src, /if\s*\(result\.wafBlocked\)\s*\{[\s\S]*?res\.writeHead\(503[\s\S]*?wafBlocked:\s*true/);
});
