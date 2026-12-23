"use strict";

/**
 * The frontend proxy.
 *
 * The Antigravity web frontend is served by the language server on a loopback
 * port. The host server sits in front of it and does three things:
 *
 *   1. It serves the frontend HTML itself and injects the agentic patches
 *      (live.css and live.js from the runtime patch dir) as a script tag, so a
 *      plain browser gets the same UI the IDE gets.
 *
 *   2. It proxies every other request to the language server, so the API
 *      calls land on the same origin as the page and the browser needs no CORS
 *      relaxation.
 *
 *   3. It mints a bootstrap token and hands it to the page. The frontend reads
 *      the bootstrap token from the URL fragment (the IDE navigates to
 *      `#t=<bootstrapToken>`, see dist/utils.js loadHubWindowUrl and
 *      dist/authBootstrap.js withBootstrapTokenFragment), so the host rewrites
 *      the index HTML to append the fragment and lets the fragment flow
 *      through to the app.
 */

const fs = require("node:fs");
const path = require("node:path");

const { patchDir } = require("./paths");

const PATCH_SCRIPT_PATH = "/__agy/patches.js";
const PATCH_STYLE_PATH = "/__agy/patches.css";
const PATCH_REV_PATH = "/__agy/rev";

/** Read a file from the runtime patch dir, cached by mtime. */
const assetCache = new Map();

function readPatchAsset(name) {
  const file = path.join(patchDir(), name);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return { text: "", rev: "missing" };
  }
  const key = `${file}:${stat.mtimeMs}:${stat.size}`;
  const cached = assetCache.get(key);
  if (cached) return cached;
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    text = "";
  }
  const entry = { text, rev: `${stat.mtimeMs}-${stat.size}` };
  assetCache.set(key, entry);
  // Keep the cache from growing without bound.
  if (assetCache.size > 8) {
    const oldest = assetCache.keys().next().value;
    assetCache.delete(oldest);
  }
  return entry;
}

/**
 * A revision string for the patch bundle. It changes when any patch file
 * changes, so the browser can bust its cache.
 */
function patchRev() {
  const names = ["live.css", "live.js", "backgrounds.js", "accountProxy.js"];
  const parts = names.map((name) => {
    const asset = readPatchAsset(name);
    return `${name}:${asset.rev}`;
  });
  return parts.join("|");
}

/**
 * The script that loads the agentic patches into a plain browser page.
 *
 * The IDE injects live.js by calling executeJavaScript on the hub contents
 * (customPatches.js:3193). In a browser the same thing is a script tag, so
 * this file fetches the patch assets and evaluates them, in the order the IDE
 * uses: live.js, which already has backgrounds.js prepended to it.
 */
const PATCH_LOADER = `
(async () => {
  const rev = document.currentScript && document.currentScript.dataset.rev;
  const cssHref = ${JSON.stringify(PATCH_STYLE_PATH)} + (rev ? "?v=" + encodeURIComponent(rev) : "");
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = cssHref;
  document.head.appendChild(style);
  const load = (url) =>
    fetch(url + (rev ? "?v=" + encodeURIComponent(rev) : ""), { credentials: "same-origin" })
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => {
        if (!text) return;
        try {
          // The patches are IIFE bundles that attach themselves to window.
          new Function(text)();
        } catch (err) {
          console.warn("[agy-host] patch failed to run", err);
        }
      });
  try {
    // The runtime live.js already has backgrounds.js prepended to it by
    // syncRuntimePatchDir (index.mjs), so running backgrounds.js again would
    // double-register its listeners. The IDE has the same guard at
    // customPatches.js:3166.
    await load(${JSON.stringify("/__agy/live.js")});
  } catch (err) {
    console.warn("[agy-host] patch loader failed", err);
  }
})();
`;

/**
 * Inject the patch loader into the frontend HTML.
 *
 * The tag goes just before </body>, after the app's own script, so the app
 * bundle has parsed and the DOM it creates is patched by live.js.
 */
function injectPatches(html, rev) {
  const tag =
    `<script src="${PATCH_SCRIPT_PATH}?v=${encodeURIComponent(rev)}" ` +
    `data-rev="${encodeURIComponent(rev)}"></script>`;
  if (html.includes("</body>")) {
    return html.replace("</body>", `${tag}\n</body>`);
  }
  return `${html}\n${tag}`;
}

/**
 * Rewrite the index HTML so the agentic patches load into the page and the
 * frontend has a CSRF token on the first paint.
 *
 * The bootstrap token is not injected here. The app reads it from the URL
 * fragment, once, synchronously, at boot (eXe() in the bundle), so the
 * browser has to arrive with #t=<token> already in the URL.
 *
 * The host does the exchange server side instead: it mints the bootstrap
 * token, exchanges it for the session token, and passes that in as
 * csrfToken. The bundle reads it from __APP_CONFIG__.csrfToken (E6() at
 * offset 13903364) and sends it in the x-codeium-csrf-token header on every
 * Connect call. This is what the IDE does too.
 */
function buildIndexHtml(html, options) {
  const rev = options?.rev || patchRev();
  let out = html;
  const appConfig = options?.appConfig;
  const csrfToken = options?.csrfToken;
  if (appConfig || csrfToken) {
    // The upstream HTML has window.__APP_CONFIG__ = {...}; in a head script.
    // The host rewrites it so the token and any other config land in the
    // object the bundle reads.
    out = out.replace(
      /window\.__APP_CONFIG__\s*=\s*(\{[^}]*\});/,
      (_match, existing) => {
        let config = {};
        try {
          config = JSON.parse(existing);
        } catch {
          config = {};
        }
        if (csrfToken) config.csrfToken = csrfToken;
        if (appConfig) config = { ...config, ...appConfig };
        return `window.__APP_CONFIG__ = ${JSON.stringify(config)};`;
      }
    );
  }
  out = injectPatches(out, rev);
  return out;
}

module.exports = {
  PATCH_LOADER,
  PATCH_REV_PATH,
  PATCH_SCRIPT_PATH,
  PATCH_STYLE_PATH,
  buildIndexHtml,
  injectPatches,
  patchRev,
  readPatchAsset,
};
