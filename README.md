# agentic-patches

Official cross-platform patch suite for **Antigravity** and **Claude Code** (`linux`, `darwin`, `win32`). Pure Node.js 18+ ESM with zero runtime npm dependencies.

## Install

### Running Antigravity install (asar-lock safe)

Antigravity locks `app.asar` while running. From a local checkout of this repo, run the lock-aware installer to stop Antigravity, back up `app.asar`, apply patches, relaunch, and verify:

```sh
bash scripts/install-antigravity.sh --dry-run
bash scripts/install-antigravity.sh
```

### Agent paste prompt

If an Antigravity agent hesitates or starts auditing the repo before installing, paste the prompt in [docs/agent-install-prompt.md](docs/agent-install-prompt.md).

### Remote bootstrap

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/Fracital/agentic-patches/main/install.sh | bash
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/Fracital/agentic-patches/main/install.ps1 | iex
```

## CLI reference

```sh
agentic-patches status
agentic-patches apply [--live-only] [--antigravity-only] [--claude-only] [--skip-ls]
agentic-patches restore [--antigravity-only] [--claude-only]
agentic-patches update [--check]
agentic-patches mods [status|off|on|enable <id>|disable <id>]

agentic-patches sticker list
agentic-patches sticker get <id|emoji|gif> [--out <path>]
agentic-patches sticker sync [--mirror-legacy]
agentic-patches sticker audit [--fix]

agentic-patches prompt status
agentic-patches prompt diff
agentic-patches prompt sync [--from claude|antigravity|auto] [--dry-run]

agentic-patches accounts status
agentic-patches accounts setup --remote <host> [--user <user>] [--port <port>]
agentic-patches accounts setup --local
agentic-patches accounts sync
agentic-patches accounts save <name>

agentic-patches agy-account <status|list|switch|usage|auto-switch>
agentic-patches agy-agents <list|get|whoami|send>
```

## Running Antigravity as stock

Turn every mod off to get unpatched behavior back:

```sh
agentic-patches mods off      # every mod off
agentic-patches mods on       # every mod on
agentic-patches mods disable personaMod
agentic-patches mods status
```

After a restart with every mod off (or `"patchesEnabled": false` in `~/.config/agentic-patches/config.json`, or
`AGY_PATCHES_DISABLED=1` in the environment), Antigravity runs without the live.js/live.css injection, the account
proxy, the shared language server flags and the onboarding storage writes. At startup the patch also puts the active
profile's real login back into `~/.gemini/jetski-standalone-oauth-token*` and removes persona models from
`antigravity_state.pbtxt` (a backup is kept next to it), so the stock model picker and sign-in work.
`AGY_PATCHES_DISABLED=0` forces the patches on.

## Verification and screenshot capture

Run the unit and mock-DOM test suite:

```sh
node --test tests/*.test.mjs
```

Regenerate the live Antigravity IDE screenshots in `docs/screenshots/` (requires a running local Antigravity language server and headless Brave):

```sh
node tests/capture-docs-screenshots.mjs
```

## Asking Scott for authorization on work

The authorization mailbox is the MCP server `agent-mail-mcp`: `agent_mail_inbox` lists the
newest inbound authorization messages, `agent_mail_send` starts a new internal authorization
request, and `agent_mail_reply` answers one end to end, checks the model's bytes, signs with
DKIM and sends it to the address the mail came from. The reply quotes Scott's grant sentence
verbatim from his own email. The full how-to is in [docs/agent-mail.md](docs/agent-mail.md).

## Features

- **Multi-Monitor Bridge (`multiMonitor.js`, `multiMonitorUi.js`)**: Two taskbar-aware windows using `display.workArea`, 4 workflow modes, live rearrangement on chat send and agent run-state changes, idle demotion timer, per-pane pinning, `Swap Monitors` / `Re-snap Windows`, and clean pre-split bounds restoration when disabled.
- **Browser tab bar and repositionable sidebar (`tabStrip.js`)**: `top`, `left`, `right`, or `bottom` docking via right-click context menu, hide/restore pill, HTML5 drag-and-drop tab reordering, collapsible folder tab groups with 8 Material colors, pinned tabs, and right-side Settings, SSH, Multi-Monitor, and Profile controls.
- **Antigravity account switcher, plan column, and nicknames**: Integrates with Antigravity's native sidebar and composer, adds **Accounts**, **Mods**, and **Multi-Monitor** tabs inside Settings, detects real account tiers (`Ultra`, `Pro`, `Free`) via `loadCodeAssist`, supports inline editable nicknames, and masks displayed identity cleanly as `Darcy Reed`.
- **Combined account pool proxy**: Intercepts Google quota endpoints (`:retrieveUserQuotaSummary`, `:retrieveUserQuota`) in `accountProxy.js` so Antigravity's native chat bar quota popup reports combined pool headroom across all active accounts.
- **Cross-project messaging (`agy-agents` and LS patch)**: Installs `agy-agents` symlinks into `~/.local/bin`, `~/bin`, and the patch runtime dir, discovers both `hub_*.json` and `ls_*.json` daemons, retries cleanly across unpatched servers, and atomically patches Linux ELF64 `language_server` binaries under both app installs and `~/.antigravity-hub-server/bin/*/language_server`.
- **On-demand transparent stickers**: Tracks SHA-256 checksums for all 27 transparent GIF stickers in `stickers/manifest.json`, fetches missing GIFs from the `stickers-v1` GitHub release, and audits conversation artifact directories for opaque or mismatched GIFs.
- **Claude Code and Antigravity prompt sync**: Keeps `~/.claude/CLAUDE.md` and Antigravity global rule files aligned while adapting IDE-specific sections and preserving host-only subsections.
- **Claude Code `prompt-editor` plugin**: Installs and enables `patches/claude/prompt-editor` in `~/.claude/settings.json` without overwriting existing API keys or unrelated settings.
- **Onboarding and permission defaults**: Running `agentic-patches apply` pre-configures onboarding completion (`antigravity_state.pbtxt` and `.claude.json`), Antigravity Turbo permissions, and Claude Code `bypassPermissions` defaults.

## Screenshots

All screenshots below are captured directly from the live Antigravity 2.41.3 IDE with `agentic-patches` applied (demo account handles are used in place of real emails).

### Browser tab bar and folder tab groups

Google-style horizontal tab strip with pinned tabs on the left, collapsible color-coded folder tab groups (`infra`, `holyWisp`, `agentic-patches`), drag-and-drop tab reordering, live running status dots, and a right-side action cluster for Multi-Monitor toggle, SSH, Settings, and the `Darcy Reed - Ultra` profile chip.

![Top browser tab bar with pinned tabs, folder groups, and right-side actions in Antigravity 2.41.3](docs/screenshots/browser-tabs-top.png)

### Repositionable vertical sidebar and right-click menu

Right-click the tab strip or Antigravity sidebar to toggle visibility or dock it on any edge: `Top (Browser Tabs)`, `Vertical Left`, `Vertical Right`, or `Bottom (Browser Tabs)`. Includes inline folder group creation, color swatches, tab pinning, split-pane actions, and quick Multi-Monitor controls.

![Vertical sidebar docked right with the reposition and quick-actions context menu open](docs/screenshots/sidebar-reposition-menu.png)

### Multi-Monitor Bridge

Opens two taskbar-aware (`display.workArea`) Antigravity windows with normal OS multitasking (no `alwaysOnTop`, `fullscreen`, or `kiosk` lock) and bridges open chat panes across both displays. Includes a live dual-monitor preview diagram, 4 workflow modes (`Active / Inactive Split`, `Even Bridge (50/50)`, `Focus + Dashboard`, `Custom Ratio`), automatic promotion to the Active monitor when you send a message or focus a pane, configurable idle demotion delay, per-pane monitor pinning (`M1` / `M2` / `Auto`), display pickers, and optional single-monitor 50/50 split.

![Multi-Monitor Bridge Settings tab inside Antigravity 2.41.3 with dual-monitor preview and workflow modes](docs/screenshots/multi-monitor-settings.png)

### Account pool, plan column, usage rings, and themes

Redesigned account dropdown and Settings tab with a dedicated `Plan` column (`Ultra`, `Pro`, `Free`), 4 quota rings per account (`Gemini 5h`, `Gemini Wk`, `Claude 5h`, `Claude Wk`), inline editable nicknames, per-account pool toggles, delete buttons, and an `Auto-switch` switch. Pairs with live Mod Manager toggles and custom frosted glass themes/shaders (shown here with the Hot Pink preset and holiday snow cap).

![Account pool dropdown with Plan column, usage rings, and Hot Pink frosted theme](docs/screenshots/account-pool-and-themes.png)
