"use strict";

// Prebuilt CommonJS GUI plugin. All imports belong to OpenCode's documented
// shared runtime; no app.asar injection or extra server process is required.
const { Plugin, Ipc } = require("@opencode/plugin/gui");
const { Schema } = require("effect");

const DEFAULT_LOCAL_URL = "http://127.0.0.1:4096";
const DEFAULT_CONFIG = Object.freeze({
  mode: "sidecar",
  serverUrl: DEFAULT_LOCAL_URL,
  preferredModel: "",
});

const ConfigSchema = Schema.Struct({
  mode: Schema.String,
  serverUrl: Schema.String,
  preferredModel: Schema.String,
});
const StatusSchema = Schema.Struct({
  ok: Schema.Boolean,
  mode: Schema.String,
  url: Schema.String,
  version: Schema.String,
  providers: Schema.Array(Schema.String),
  models: Schema.Array(Schema.String),
  error: Schema.String,
});
const Backend = Ipc.define({
  id: "agentic-patches-opencode.backend",
  methods: {
    getConfig: { output: ConfigSchema },
    saveConfig: { input: ConfigSchema, output: ConfigSchema },
    inspect: { output: StatusSchema },
  },
});

function validatedLocalUrl(value) {
  const raw = String(value || "").trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid local OpenCode server URL");
  }
  if (!(["http:", "https:"].includes(url.protocol)) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash ||
      (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("OpenCode API URL must be a local HTTP(S) address without credentials or paths");
  }
  return url.origin;
}

function normalizeConfig(input) {
  const mode = input && input.mode === "local" ? "local" : "sidecar";
  if (input?.mode !== "local" && input?.mode !== "sidecar") {
    throw new Error("Select either the desktop sidecar or the local OpenCode server");
  }
  const preferredModel = String(input.preferredModel || "").trim();
  if (preferredModel.length > 160 || /[\x00-\x1f\x7f]/.test(preferredModel)) {
    throw new Error("Preferred model must be at most 160 printable characters");
  }
  return { mode, serverUrl: validatedLocalUrl(input.serverUrl), preferredModel };
}

async function fetchJson(base, route, headers, signal) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 3500);
  const abort = () => ctrl.abort();
  signal?.addEventListener?.("abort", abort, { once: true });
  try {
    const url = new URL(route, `${base.replace(/\/+$/, "")}/`);
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      signal: ctrl.signal,
    });
    if (!response.ok) throw new Error(`OpenCode API returned HTTP ${response.status}`);
    const length = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(length) && length > 1024 * 1024) throw new Error("OpenCode API response is too large");
    const text = await response.text();
    if (text.length > 1024 * 1024) throw new Error("OpenCode API response is too large");
    return JSON.parse(text);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener?.("abort", abort);
  }
}

function dataArray(response) {
  if (Array.isArray(response)) return response;
  return Array.isArray(response?.data) ? response.data : [];
}

async function inspectBackend(ctx, config, signal) {
  let base = config.serverUrl;
  let headers = {};
  if (config.mode === "sidecar") {
    const endpoint = ctx.serverEndpoints?.get?.("sidecar");
    if (!endpoint?.url) {
      return { ok: false, mode: config.mode, url: "", version: "", providers: [], models: [], error: "Desktop OpenCode server is unavailable" };
    }
    base = endpoint.url;
    headers = endpoint.headers || {};
  }
  // Endpoint headers (including the main-process sidecar credential) never
  // cross IPC. Mask any URL credentials in the address shown in Settings.
  let displayedUrl = "";
  try {
    const shown = new URL(base);
    shown.username = "";
    shown.password = "";
    shown.search = "";
    shown.hash = "";
    displayedUrl = shown.toString();
  } catch {}
  const result = { ok: false, mode: config.mode, url: displayedUrl, version: "", providers: [], models: [], error: "" };
  try {
    const info = await fetchJson(base, "/api/info", headers, signal);
    result.ok = true;
    result.version = String(info?.version || "");
  } catch (err) {
    result.error = err?.name === "AbortError" ? "OpenCode API check timed out" : String(err?.message || "OpenCode API unavailable");
    return result;
  }
  // These requests are informational. An older API version may omit them.
  const [providerResult, modelResult] = await Promise.allSettled([
    fetchJson(base, "/api/provider", headers, signal),
    fetchJson(base, "/api/model", headers, signal),
  ]);
  if (providerResult.status === "fulfilled") {
    result.providers = dataArray(providerResult.value)
      .map((entry) => String(entry?.id || "")).filter(Boolean).slice(0, 24);
  }
  if (modelResult.status === "fulfilled") {
    result.models = dataArray(modelResult.value)
      .map((entry) => String(entry?.id || entry?.modelID || "")).filter(Boolean).slice(0, 24);
  }
  return result;
}

function makeSettingsPage(ctx, client) {
  const root = document.createElement("section");
  root.style.cssText = "padding:24px;max-width:720px;display:grid;gap:14px;color:inherit";
  const title = document.createElement("h2");
  title.textContent = "Agentic Patches: OpenCode backend";
  root.append(title);

  const description = document.createElement("p");
  description.textContent = "Connect to OpenCode Desktop's server or an existing local OpenCode API. These settings control the Agentic Patches integration, not OpenCode's own model selection.";
  root.append(description);

  const labelled = (label, input) => {
    const group = document.createElement("label");
    group.style.cssText = "display:grid;gap:5px";
    const caption = document.createElement("span");
    caption.textContent = label;
    group.append(caption, input);
    root.append(group);
  };
  const mode = document.createElement("select");
  for (const [value, text] of [
    ["sidecar", "OpenCode Desktop sidecar (automatic)"],
    ["local", "Existing local OpenCode API server"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    mode.append(option);
  }
  labelled("Backend connection", mode);

  const serverUrl = document.createElement("input");
  serverUrl.type = "url";
  serverUrl.placeholder = DEFAULT_LOCAL_URL;
  serverUrl.value = DEFAULT_LOCAL_URL;
  labelled("Local API URL", serverUrl);
  const model = document.createElement("input");
  model.type = "text";
  model.placeholder = "Optional preferred integration model";
  labelled("Preferred integration model", model);

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:10px;flex-wrap:wrap";
  const save = document.createElement("button");
  save.type = "button";
  save.textContent = "Save backend settings";
  const check = document.createElement("button");
  check.type = "button";
  check.textContent = "Check connection";
  actions.append(save, check);
  root.append(actions);

  const state = document.createElement("p");
  state.setAttribute("role", "status");
  state.setAttribute("aria-live", "polite");
  root.append(state);
  const details = document.createElement("pre");
  details.style.cssText = "white-space:pre-wrap;word-break:break-word;max-height:200px;overflow:auto";
  root.append(details);

  const updateVisibility = () => { serverUrl.disabled = mode.value !== "local"; };
  mode.addEventListener("change", updateVisibility);
  void client.getConfig().then((config) => {
    mode.value = config.mode;
    serverUrl.value = config.serverUrl;
    model.value = config.preferredModel;
    updateVisibility();
  }).catch((err) => { state.textContent = String(err?.message || err); });
  const refresh = async () => {
    state.textContent = "Checking OpenCode API...";
    details.textContent = "";
    try {
      const result = await client.inspect();
      state.textContent = result.ok ? `Connected to OpenCode ${result.version || "server"}` : result.error;
      details.textContent = [
        `Endpoint: ${result.url || "none"}`,
        `Providers: ${result.providers.join(", ") || "unavailable"}`,
        `Models: ${result.models.join(", ") || "unavailable"}`,
      ].join("\n");
    } catch (err) { state.textContent = String(err?.message || err); }
  };
  check.addEventListener("click", () => void refresh());
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      await client.saveConfig({ mode: mode.value, serverUrl: serverUrl.value, preferredModel: model.value });
      state.textContent = "Backend settings saved";
      await refresh();
    } catch (err) { state.textContent = String(err?.message || err); }
    finally { save.disabled = false; }
  });
  updateVisibility();
  void refresh();
  return root;
}

module.exports = Plugin.define({
  i18n: { en: { "settings.title": "Agentic Patches", "settings.backend": "OpenCode backend" } },
  setup(ctx) {
    const { Command, SettingsPage } = require("@opencode/plugin/gui");
    const client = ctx.main(Backend);
    ctx.add(SettingsPage, {
      id: "agentic-patches-backend",
      icon: "server",
      get title() { return ctx.t("settings.title"); },
      get entries() { return [{ id: "backend", title: ctx.t("settings.backend"), keywords: "provider backend opencode local api" }]; },
      render: () => makeSettingsPage(ctx, client),
    });
    ctx.add(Command, () => ({
      id: "backend-settings",
      title: "Agentic Patches: backend settings",
      run: () => ctx.layout.settings("agentic-patches-backend"),
    }));
  },
  main(ctx) {
    const store = ctx.storage.store("backend", { schema: ConfigSchema, initial: { ...DEFAULT_CONFIG } });
    ctx.provide(Backend, {
      getConfig: () => ({ ...store.value }),
      saveConfig: (input) => {
        const next = normalizeConfig(input);
        store.set(next);
        return next;
      },
      inspect: (_input, caller) => inspectBackend(ctx, store.value, caller?.signal || ctx.signal),
    });
  },
});
