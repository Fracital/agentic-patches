import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const TABSTRIP_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), "utf8");
const PROXY_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
const CHATGPT_COS_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/chatgptCos.js"), "utf8");
const PERSONA_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/personaMod.js"), "utf8");
const AGY_AGENTS_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/agy-agents.mjs"), "utf8");

test("agy-agents.mjs extractWorkspacePath handles Windows file:///C:/... URIs without leading slash", () => {
  const start = AGY_AGENTS_SRC.indexOf("function extractWorkspacePath(");
  assert.ok(start >= 0);
  const body = AGY_AGENTS_SRC.slice(start, start + 1200);
  assert.match(
    body,
    /fileURLToPath|win32|\[a-zA-Z\]:/,
    "extractWorkspacePath must normalize Windows file:// URIs instead of raw uri.slice(7)"
  );
});

test("tabStrip.js archiveConversation and deleteConversation push delete deltas to __agyConversationStore and prune stale knownPinnedTabs", () => {
  const archStart = TABSTRIP_SRC.indexOf("function archiveConversation(");
  const delStart = TABSTRIP_SRC.indexOf("function deleteConversation(");
  assert.ok(archStart > 0 && delStart > archStart);
  const archBody = TABSTRIP_SRC.slice(archStart, delStart);
  const delBody = TABSTRIP_SRC.slice(delStart, delStart + 1000);
  assert.match(archBody, /store\.applyDelta\(\s*\{\s*id,\s*deleted:\s*true\s*\}/, "archiveConversation must push deleted:true delta to store");
  assert.match(delBody, /store\.applyDelta\(\s*\{\s*id,\s*deleted:\s*true\s*\}/, "deleteConversation must push deleted:true delta to store");
  assert.match(
    TABSTRIP_SRC,
    /if \(lsConv && !lsConv\.pinned\) \{\s*knownPinnedTabs\.delete\(pid\);\s*continue;\s*\}/,
    "knownPinnedTabs loop must prune entries explicitly marked unpinned by lsConv"
  );
});

test("accountProxy.js remote sync bundle merge and live.js direct promotion align pendingNewThread TTLs to 10 minutes", () => {
  const mergeStart = PROXY_SRC.indexOf("if (bundle.personaMod.pendingNewThreadVariant");
  assert.ok(mergeStart > 0);
  const mergeSlice = PROXY_SRC.slice(mergeStart, mergeStart + 1200);
  assert.doesNotMatch(mergeSlice, /120_000/, "accountProxy merge must not use 120_000 (2m) TTL for pendingNewThread variants");
  assert.match(mergeSlice, /10 \* 60_000/, "accountProxy merge must use 10 * 60_000 TTL");

  const directPromoStart = LIVE_SRC.indexOf("cachedPersonaState.pendingNewThreadVariant || latestConfig?.personaMod?.pendingNewThreadVariant");
  assert.ok(directPromoStart > 0);
  const directPromoSlice = LIVE_SRC.slice(directPromoStart, directPromoStart + 500);
  assert.doesNotMatch(directPromoSlice, /120_000/, "live.js direct pendingNewThreadVariant promotion must not use 120_000 (2m) TTL");
  assert.match(directPromoSlice, /10 \* 60_000/, "live.js direct pendingNewThreadVariant promotion must use 10 * 60_000 TTL");
});

test("Windows local SQLite cookie readers use python on win32 instead of hardcoded python3", () => {
  const apIdx = PROXY_SRC.indexOf("SELECT host_key, name, path, is_secure, is_httponly, value, hex(encrypted_value) FROM cookies WHERE host_key LIKE '%claude.ai%'");
  assert.ok(apIdx > 0);
  const apSlice = PROXY_SRC.slice(apIdx - 200, apIdx + 900);
  assert.doesNotMatch(apSlice, /spawnSync\("python3"/, "accountProxy.js must not hardcode python3 on win32");
  assert.match(apSlice, /process\.platform === "win32" \? "python" : "python3"/);
  assert.match(apSlice, /pathlib\.Path\(p\)\.as_uri\(\)/);

  const cosIdx = CHATGPT_COS_SRC.indexOf("WHERE host_key LIKE '%chatgpt.com%'");
  assert.ok(cosIdx > 0);
  const cosSlice = CHATGPT_COS_SRC.slice(cosIdx - 260, cosIdx + 600);
  assert.doesNotMatch(cosSlice, /spawnSync\("python3"/, "chatgptCos.js must not hardcode python3 on win32");
  assert.match(cosSlice, /process\.platform === "win32" \? "python" : "python3"/);
  assert.match(cosSlice, /pathlib\.Path\(p\)\.as_uri\(\)/);

  const pmIdx = PERSONA_SRC.indexOf("AISTUDIO_GOOGLE_COOKIE_NAMES.join(\",\")");
  assert.ok(pmIdx > 0);
  const pmSlice = PERSONA_SRC.slice(pmIdx - 120, pmIdx + 120);
  assert.doesNotMatch(pmSlice, /execFileSync\("python3"/, "personaMod.js must not hardcode python3 on win32");
  assert.match(pmSlice, /process\.platform === "win32" \? "python" : "python3"/);
});
