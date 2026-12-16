# prompt-editor

A Claude Code mod that edits what sessions send the model, from a "System prompt" pane in the desktop app (the terminal, VS Code and mobile surfaces draw it too).

Open it with `/prompt-editor`, or `/prompt-editor <path>` to open one file straight away.

## Tabs

- **Files** lists every instruction file a session can load and edits it in place: `~/.claude/CLAUDE.md`, the project's `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, CLAUDE.md files in folders above the project, output styles, agents, rules, skills (`skills/<name>/SKILL.md`), slash commands, and the memory files the engine loaded. New file makes any of these from a template, for every project (`~/.claude`) or this one (`.claude`).
- **Editor** edits one file. Each save copies the text it replaced to `~/.claude/prompt-editor/history/<path>/<UTC time>.md`; History loads a copy back. A save stops when the file changed on disk after it was opened, with Overwrite and "Load the disk version" to choose from.
- **Prompt** lists the system prompt's sections as the engine composes them (`lean_body`, `pronouns`, `action_caution`, `user_privacy`, `memory`, `env_info_simple`, ...). Pick one to rewrite it or leave it out, move any section with the arrows, and add sections of your own anywhere in the session part. Full text shows the whole composed prompt with a Copy button.
- **Context** edits the blocks sent with a conversation's first user message: `claudeMd` (the CLAUDE.md files as sent), `userEmail`, `attachedProject`, and blocks of your own. `gitStatus` and `currentDate` are shown read only, since the engine sends its own copy of those whatever a hook answers.
- **Tools** edits the description the model reads for any tool, MCP tools included. Load tools lists them; the filter narrows a long list.
- **Attribution** replaces or empties the lines Claude is asked to end commit messages and pull request bodies with.
- **Profiles** saves every edit in effect as a JSON file in `~/.claude/prompt-editor/profiles/` and loads one back. Loading or clearing a layer copies the old edits to `~/.claude/prompt-editor/history/layers/` first.

## Layers

Every edit is saved for one of two layers, picked at the top of the Prompt, Context, Tools, Attribution and Profiles tabs:

- **Everywhere**: the mod's store, applied in every session.
- **This project**: `.claude/prompt-editor.json` in the project root, a plain JSON file that can be committed. It wins over Everywhere key by key.

## Safety sections are add-only

Sections and tool descriptions that hold safety rules (Action categories and confirming risky actions, prompt injection, privacy, copyright, the security-testing line, Bash's destructive-command rules) take added lines only: a save that cuts or changes one of their lines is refused and names the line, and they cannot be left out. The check runs again when a request is composed, so an edit written into the store or a JSON file by hand can only add to them too. Text a host or provider adds outside the engine's composition is not a section and no hook reaches it.

## When edits take effect

A conversation keeps the system prompt, tool descriptions and context it started with. Edits reach new sessions, and the current one after `/clear` or a compaction.

## Commands

- `/prompt-editor --sections` lists the composed sections with their state; `--sections <id>` prints one.
- `/prompt-editor --full` prints the whole composed prompt.
- `/prompt-editor --config` prints the edits in effect as JSON.
- `/prompt-editor --profile <name>` loads a profile.

They run under `claude -p` with no model call. The model can read the composed sections through the `mcp__prompt-editor__prompt_sections` tool; it cannot edit them.

## Files

- `hooks/register.tsx`: the hooks
- `hooks/views.tsx`: the pane
- `hooks/actions.ts`: what the pane's buttons do
- `hooks/config.ts`: the config, its layers, and how edits apply
- `hooks/sections.ts`: the add-only check for safety text
- `hooks/catalog.ts`: where instruction files live, templates, backup names
- `types/index.d.ts`: the `$.state` contract
- `tests/editor.test.tsx`: `claude plugin test <this folder>`
