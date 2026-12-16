# agentic-patches

Cross-platform patch suite for **Antigravity** and **Claude Code** (`linux`, `darwin`, `win32`). Pure Node.js 18+ ESM with zero runtime npm dependencies.

## Features

- **Antigravity Material 3 account switcher**: Integrates directly with Antigravity's native Google Account row, renders a compact Material 3 account popover anchored cleanly in the UI, and discovers profiles dynamically from `~/.gemini*` and `agy-account` state.
- **Combined account pool proxy**: Intercepts Google quota endpoints (`:retrieveUserQuotaSummary`, `:retrieveUserQuota`) in `accountProxy.js` so Antigravity's native chat bar quota popup reports combined pool headroom across all signed-in accounts, with a single restrained summary line inside the chat bar popup.
- **On-demand transparent stickers**: Tracks SHA-256 checksums for all 27 transparent GIF stickers in `stickers/manifest.json`, fetches missing GIFs from the `stickers-v1` GitHub release, and audits conversation artifact directories for opaque or mismatched GIFs.
- **Claude Code and Antigravity prompt sync**: Keeps `~/.claude/CLAUDE.md` and Antigravity global rule files aligned while adapting IDE-specific sections (`trigger: always_on`, `SendUserFile` vs artifact image links) and preserving host-only subsections.
- **Claude Code `prompt-editor` plugin**: Installs and enables `patches/claude/prompt-editor` in `~/.claude/settings.json` without overwriting existing API keys or unrelated settings.
- **Cross-project messaging**: Pure Node.js ports of `agy-account` and `agy-agents`, plus ELF64 binary patch support for `language_server` on Linux.

## Quick install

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

agentic-patches sticker list
agentic-patches sticker get <id|emoji|gif> [--out <path>]
agentic-patches sticker sync [--mirror-legacy]
agentic-patches sticker audit [--fix]

agentic-patches prompt status
agentic-patches prompt diff
agentic-patches prompt sync [--from claude|antigravity|auto] [--dry-run]

agentic-patches agy-account <status|list|switch|usage|auto-switch>
agentic-patches agy-agents <list|get|whoami|send>
```
