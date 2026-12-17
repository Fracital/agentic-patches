#!/usr/bin/env node
/**
 * Thin compatibility shim delegating to the unified Electron Chat MCP server
 * (patches/electron-chat-mcp/server.mjs).
 */
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ELECTRON_CHAT_TOOLS,
  PROTOCOL_VERSION,
  SERVER_INFO,
  executeTool,
  handleRpcMessage,
  startStdioServer,
} from "../electron-chat-mcp/server.mjs";
import { appendVisibleHistory, createStickyThreadStore } from "./stickyThreads.mjs";

export const BRIDGE_TOOLS = ELECTRON_CHAT_TOOLS;
export { ELECTRON_CHAT_TOOLS, PROTOCOL_VERSION, SERVER_INFO, handleRpcMessage, startStdioServer };

const INITIAL_CONTEXT_LIMIT = 4000;

function buildInitialContextPreamble(project) {
  const name = project?.name || "project";
  const dir = project?.path || "";
  const bound = project?.cosBound ? "registered project root" : "local directory";
  return [
    "[agentic-bridge: first message of this project thread]",
    `Working directory: ${name} (${dir}), ${bound}.`,
    "Use this as grounding for the whole thread. Answer the request below directly and ask only essential clarifying questions.",
    "--- user request ---",
  ]
    .join("\n")
    .slice(0, INITIAL_CONTEXT_LIMIT);
}

async function runLegacyGoalProjectPrompt(args, deps) {
  const folder = String(args.project_dir || args.cwd || "").trim();
  const prompt = String(args.prompt || "").trim();
  if (!folder) throw new Error("project_dir is required for sticky threads");
  if (!prompt) throw new Error("prompt is required");
  const homeDir = deps.homeDir || os.homedir();
  const stickyStore =
    deps.stickyStore ||
    createStickyThreadStore({
      homeDir,
      ...(deps.stickyStateDir ? { stateDir: deps.stickyStateDir } : {}),
      ...(deps.cosConfigFile ? { cosConfigFile: deps.cosConfigFile } : {}),
    });

  return stickyStore.withLock(folder, "goal", async (project) => {
    const prior = stickyStore.read(project.path, "goal", "default").thread;
    const history = Array.isArray(prior?.history) ? prior.history : [];
    const isNewThread = history.length === 0;
    const outboundPrompt = isNewThread ? `${buildInitialContextPreamble(project)}\n${prompt}` : prompt;
    const settings = deps.sharedSettingsFn ? deps.sharedSettingsFn({ homeDir }) : {};
    const baseUrl = String(settings?.goal?.baseUrl || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
    const model = args.model || settings?.preferredModels?.goal || "default";
    const messages = [
      ...history.map((h) => ({
        role: h.role === "model" ? "assistant" : h.role,
        content: h.text,
      })),
      { role: "user", content: outboundPrompt },
    ];
    if (typeof deps.postJsonFn !== "function") {
      throw new Error("Legacy goal provider requires chat_send via the unified electron-chat MCP");
    }
    const resp = await deps.postJsonFn(
      `${baseUrl}/chat/completions`,
      { model, messages },
      { Authorization: `Bearer ${deps.goalApiKey || ""}` }
    );
    const reply = resp?.choices?.[0]?.message?.content || "";
    stickyStore.save(project.path, "goal", "default", {
      model: resp?.model || model,
      history: appendVisibleHistory(history, prompt, reply),
    });
    return {
      ok: true,
      provider: "goal",
      model: resp?.model || model,
      response: reply,
      text: reply,
      sticky: true,
      project: { name: project.name, path: project.path, cosBound: project.cosBound },
      thread_reused: !isNewThread,
    };
  });
}

/** Execute a unified electron-chat MCP tool (delegates directly to patches/electron-chat-mcp/server.mjs). */
export async function executeBridgeTool(name, args = {}, deps = {}) {
  if (name === "project_prompt" && String(args?.provider || "").toLowerCase() === "goal" && deps?.postJsonFn) {
    return runLegacyGoalProjectPrompt(args, deps);
  }
  return executeTool(name, args, deps);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer();
}
