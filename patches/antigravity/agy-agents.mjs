#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverAntigravityUserPaths } from "../../core/platform.mjs";

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  if (process.platform === "linux" && fs.existsSync(`/proc/${num}`)) {
    return true;
  }
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function discoverLs() {
  const envAddr = (process.env.ANTIGRAVITY_LS_ADDRESS || "").trim();
  const envToken = (process.env.ANTIGRAVITY_CSRF_TOKEN || "").trim();
  if (envAddr && envToken) {
    return { addr: envAddr, token: envToken };
  }

  const { daemonDir } = discoverAntigravityUserPaths();
  const candidates = [];
  if (fs.existsSync(daemonDir)) {
    for (const ent of fs.readdirSync(daemonDir)) {
      if (!(ent.startsWith("hub_") || ent.startsWith("ls_")) || !ent.endsWith(".json")) continue;
      const full = path.join(daemonDir, ent);
      try {
        const info = JSON.parse(fs.readFileSync(full, "utf8"));
        const port = info.httpPort || info.http_port;
        const token = info.csrfToken || info.csrf_token;
        if (!info.pid || !port || !token) continue;
        if (!isPidAlive(info.pid)) continue;
        const st = fs.statSync(full);
        // Prefer hub_*.json on ties, otherwise most recently modified live daemon.
        const priority = ent.startsWith("hub_") ? 1 : 0;
        candidates.push({ priority, mtimeMs: st.mtimeMs, addr: `localhost:${port}`, token: String(token) });
      } catch {}
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      "Cannot locate running Antigravity language server (ANTIGRAVITY_LS_ADDRESS/CSRF_TOKEN unset and no live hub_*.json or ls_*.json found)"
    );
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || b.priority - a.priority);
  return {
    addr: envAddr || candidates[0].addr,
    token: envToken || candidates[0].token,
  };
}

async function rpcCall(addr, token, service, method, body) {
  const res = await fetch(`http://${addr}/${service}/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
      "x-antigravity-csrf-token": token,
      "x-codeium-csrf-token": token,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`RPC ${service}/${method} failed (HTTP ${res.status}): ${text.trim()}`);
  }
  return text.trim() ? JSON.parse(text) : {};
}

function extractWorkspacePath(projectData) {
  const resources = projectData?.projectResources?.resources || [];
  for (const res of resources) {
    if (!res || typeof res !== "object") continue;
    for (const key of ["gitFolder", "localFolder", "folder", "workspaceFolder"]) {
      const folderUri = res?.[key]?.folderUri;
      if (folderUri) {
        const uri = String(folderUri);
        if (!/^file:\/\//i.test(uri)) return uri;
        if (process.platform === "win32") {
          const winDriveMatch = uri.match(/^file:\/\/\/?([a-zA-Z]:[\\/].*)$/i);
          if (winDriveMatch) return decodeURIComponent(winDriveMatch[1]);
          try {
            return fileURLToPath(uri);
          } catch {}
        }
        return decodeURIComponent(uri.slice(7));
      }
    }
  }
  return "";
}

function loadProjects() {
  const projects = {
    "outside-of-project": { id: "outside-of-project", name: "outside-of-project", workspace: "" },
  };
  const { projectsDir } = discoverAntigravityUserPaths();
  if (!fs.existsSync(projectsDir)) return projects;
  for (const ent of fs.readdirSync(projectsDir)) {
    if (!ent.endsWith(".json")) continue;
    const full = path.join(projectsDir, ent);
    try {
      const data = JSON.parse(fs.readFileSync(full, "utf8"));
      const pid = String(data.id || ent.slice(0, -5));
      projects[pid] = {
        id: pid,
        name: String(data.name || pid),
        workspace: extractWorkspacePath(data),
      };
    } catch {}
  }
  return projects;
}

export function enrichConversation(conv, projects, selfId) {
  const cid = String(conv.id || "");
  const meta = conv.metadata || {};
  const ann = conv.annotations || {};
  const state = conv.state || {};
  const pid = String(meta.projectId || "outside-of-project");
  const proj = projects[pid] || { id: pid, name: pid, workspace: "" };
  const title = String(ann.title || "").trim();
  const summary = String(state.summary || "").trim();
  const displayTitle = title || (summary ? summary.split(/\r?\n/)[0].slice(0, 80) : "(untitled)");
  const runState = String(state.runState || "RUN_STATE_UNSPECIFIED");
  const shortState = runState.startsWith("RUN_STATE_") ? runState.slice("RUN_STATE_".length) : runState || "UNKNOWN";
  const rawTranscript =
    Array.isArray(conv.askUserTranscript)
      ? conv.askUserTranscript
      : Array.isArray(ann.askUserTranscript)
        ? ann.askUserTranscript
        : Array.isArray(meta.askUserTranscript)
          ? meta.askUserTranscript
          : [];
  const askUserTranscript = rawTranscript
    .filter((e) => e && typeof e === "object" && e.kind)
    .slice()
    .sort((a, b) => (Number(a?.seq) || 0) - (Number(b?.seq) || 0))
    .map((e) => ({
      kind: e.kind,
      id: String(e.id || ""),
      conversationId: String(e.conversationId || cid),
      source: String(e.source || "tool"),
      skipped: Boolean(e.skipped),
      seq: Number(e.seq) || 0,
      timestamp: String(e.timestamp || ""),
      label: String(e.label || ""),
      text: String(e.text || ""),
      questions: Array.isArray(e.questions) ? e.questions : [],
      answers: e.answers ?? null,
    }));
  return {
    conversationId: cid,
    title: displayTitle,
    explicitTitle: title,
    projectId: pid,
    projectName: proj.name,
    workspace: proj.workspace,
    runState,
    state: shortState,
    updateTime: String(state.updateTime || ""),
    createTime: String(meta.createTime || ""),
    pinned: Boolean(ann.pinned),
    archived: Boolean(ann.archived),
    tags: ann.tags || meta.tags || [],
    summary,
    askUserTranscript,
    isSelf: Boolean(selfId && cid === selfId),
  };
}

async function listAllConversations(addr, token, projects, selfId, limit = 50, includeArchived = false) {
  const results = [];
  let pageToken = "";
  while (results.length < limit) {
    const body = { pageSize: Math.min(100, limit - results.length), includeArchived };
    if (pageToken) body.pageToken = pageToken;
    const resp = await rpcCall(addr, token, "product.v1.ConversationService", "ListConversations", body);
    const batch = resp.conversations || [];
    for (const conv of batch) results.push(enrichConversation(conv, projects, selfId));
    pageToken = String(resp.nextPageToken || "");
    if (!pageToken || batch.length === 0) break;
  }
  return results;
}

async function resolveTarget(addr, token, projects, selfId, query) {
  if (UUID_RE.test(query)) {
    const conv = await rpcCall(addr, token, "product.v1.ConversationService", "GetConversation", {
      conversationId: query,
    });
    if (!conv?.id) throw new Error(`Conversation not found: ${query}`);
    return enrichConversation(conv, projects, selfId);
  }
  const convs = await listAllConversations(addr, token, projects, selfId, 100, false);
  const q = query.toLowerCase();
  const exact = convs.filter((c) => c.explicitTitle.toLowerCase() === q || c.projectName.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new Error(`Ambiguous recipient ${query}: ${exact.slice(0, 5).map((c) => c.conversationId).join(", ")}`);
  }
  const partial = convs.filter(
    (c) => c.title.toLowerCase().includes(q) || c.projectName.toLowerCase().includes(q) || c.workspace.toLowerCase().includes(q)
  );
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new Error(`Ambiguous recipient ${query}; pass conversationId: ${partial.slice(0, 5).map((c) => c.conversationId).join(", ")}`);
  }
  throw new Error(`No active conversation matched ${query}`);
}

export async function runAgyAgents(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log("Usage: agy-agents <list|get|whoami|send> [options]");
    return 0;
  }
  const { addr, token } = discoverLs();
  const projects = loadProjects();
  const selfId = process.env.ANTIGRAVITY_CONVERSATION_ID || "";
  const asJson = argv.includes("--json");

  if (cmd === "list") {
    const runningOnly = argv.includes("--running");
    const includeArchived = argv.includes("--include-archived");
    const projIdx = argv.indexOf("--project");
    const projFilter = projIdx !== -1 ? (argv[projIdx + 1] || "").toLowerCase() : "";
    const limIdx = argv.indexOf("--limit");
    const limit = limIdx !== -1 ? Number(argv[limIdx + 1]) || 50 : 50;

    let convs = await listAllConversations(addr, token, projects, selfId, limit, includeArchived);
    if (projFilter) {
      convs = convs.filter(
        (c) =>
          c.projectName.toLowerCase().includes(projFilter) ||
          c.projectId.toLowerCase().includes(projFilter) ||
          c.workspace.toLowerCase().includes(projFilter)
      );
    }
    if (runningOnly) convs = convs.filter((c) => c.runState === "RUN_STATE_RUNNING");
    if (asJson) {
      console.log(JSON.stringify(convs, null, 2));
      return 0;
    }
    if (convs.length === 0) {
      console.log("No matching conversations.");
      return 0;
    }
    for (const c of convs) {
      const mark = c.isSelf ? "*" : " ";
      console.log(`${mark} ${c.conversationId}  ${c.state.padEnd(10)}  ${c.projectName.slice(0, 18).padEnd(18)}  ${c.title.slice(0, 28)}  ${c.workspace || "-"}`);
    }
    return 0;
  }

  if (cmd === "get") {
    const target = argv.slice(1).find((a) => !a.startsWith("-"));
    if (!target) throw new Error("Missing target for get");
    const conv = await resolveTarget(addr, token, projects, selfId, target);
    console.log(asJson ? JSON.stringify(conv, null, 2) : `${conv.conversationId} (${conv.projectName}): ${conv.title} [${conv.state}]`);
    return 0;
  }

  if (cmd === "whoami") {
    const info = { conversationId: selfId, projectId: process.env.ANTIGRAVITY_PROJECT_ID || "", lsAddress: addr };
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }

  if (cmd === "send") {
    const pos = [];
    let senderId = selfId;
    let raw = false;
    let title = "";
    for (let i = 1; i < argv.length; i += 1) {
      const a = argv[i];
      if (a === "--from") {
        senderId = argv[++i] || "";
      } else if (a === "--title") {
        title = argv[++i] || "";
      } else if (a === "--raw") {
        raw = true;
      } else if (a === "--json" || a === "--stdin") {
        continue;
      } else {
        pos.push(a);
      }
    }
    const recipient = pos[0];
    if (!recipient) throw new Error("Missing recipient");
    let bodyText = pos.slice(1).join(" ").trim();
    if (argv.includes("--stdin") || bodyText === "-") {
      bodyText = fs.readFileSync(0, "utf8").trim();
    }
    if (!bodyText) throw new Error("Message text cannot be empty");
    const target = await resolveTarget(addr, token, projects, selfId, recipient);
    const content = raw
      ? bodyText
      : [`[Cross-project message]`, senderId ? `sender_conversation_id: ${senderId}` : "", "", bodyText]
          .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
          .join("\n");
    const payload = {
      recipient: target.conversationId,
      content,
      displayTitle: title || "Cross-project message",
      ...(senderId ? { senderId } : {}),
    };
    try {
      await rpcCall(addr, token, "exa.language_server_pb.LanguageServerService", "SendAgentMessage", payload);
    } catch (err) {
      if (senderId && String(err?.message || "").includes("cross-project messaging is not allowed")) {
        const fallbackPayload = {
          recipient: target.conversationId,
          content,
          displayTitle: title || "Cross-project message",
        };
        await rpcCall(addr, token, "exa.language_server_pb.LanguageServerService", "SendAgentMessage", fallbackPayload);
      } else {
        throw err;
      }
    }
    console.log(asJson ? JSON.stringify({ ok: true, recipient: target.conversationId }) : `Delivered to ${target.conversationId}`);
    return 0;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

function isMainEntry(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath);
  }
}

const isEntry = isMainEntry(import.meta.url);
if (isEntry) {
  runAgyAgents().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err.message}`);
      process.exit(1);
    }
  );
}
