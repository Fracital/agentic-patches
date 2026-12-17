# OpenCode Desktop integration

OpenCode Desktop 2.5.1 exposes a native `./gui-experimental` plugin loader. This target installs a local GUI plugin and registers its path in the user's global `opencode.jsonc`. It does not rewrite `app.asar`, touch the bundled `opencode-cli`, or start a separate OpenCode server.

The plugin contributes **Settings > Agentic Patches** and the command **Agentic Patches: backend settings**. A main-process IPC contract, `agentic-patches-opencode.backend`, reads OpenCode's authenticated desktop sidecar or an existing loopback API server such as `http://127.0.0.1:4096`. Credentials from the sidecar remain in Electron's main process. The settings page can save the integration connection and an optional preferred integration model; it does not change OpenCode's native model selection.

ESM integration from `patches/opencode/index.mjs`:

```js
import {
  applyOpenCodePatches,
  getOpenCodeStatus,
  restoreOpenCodePatches,
  discoverOpenCodeDesktopInstallations,
} from "./patches/opencode/index.mjs";

const installations = discoverOpenCodeDesktopInstallations();
const status = getOpenCodeStatus();
const applied = applyOpenCodePatches();
const restored = restoreOpenCodePatches();
```

Longer aliases `applyOpenCodeDesktopPatches`, `getOpenCodeDesktopStatus`, and `restoreOpenCodeDesktopPatches` also exist. `inspectOpenCodeDesktopAsar(path)` tests one archive without reading its whole contents or modifying it. Calls accept optional `asarPath`, `home`, `configPath`, `configDir`, `dataDir`, `pluginDir`, and `statePath` overrides for isolated integration tests.

Apply requires a verified GUI loader anchor in a discovered OpenCode Desktop archive. Without it, the operation reports an unsupported build and makes no changes. It installs two managed plugin files in the user data directory, backs up an existing global config with permission `0600`, and surgically adds the plugin path to the JSONC plugin array. On restore, an unchanged config is restored byte-for-byte from the backup. If another process edited it, restore removes only the managed plugin entry. It refuses to remove modified plugin files.

The installed OpenCode application picks up new plugins on its normal reload lifecycle. This integration deliberately does not control a running desktop process.

Focused tests: `node --test tests/opencodeDesktop.test.mjs`.
