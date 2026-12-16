import type { EngineInterface } from 'claude-code'

import type {
  PromptEditorFile,
  PromptEditorGroup,
  PromptEditorLoaded,
  PromptEditorPlaces,
  PromptEditorScope,
} from '../types'

export const GROUPS: readonly { group: PromptEditorGroup; title: string; hint: string }[] = [
  {
    group: 'instructions',
    title: 'Instructions (CLAUDE.md)',
    hint: 'Sent with the first message of every conversation.',
  },
  {
    group: 'output-styles',
    title: 'Output styles',
    hint: 'Replace the coding part of the system prompt; pick one with outputStyle in settings.',
  },
  { group: 'agents', title: 'Agents', hint: 'Each file is one subagent type and its system prompt.' },
  { group: 'rules', title: 'Rules', hint: 'Instruction files under .claude/rules.' },
  { group: 'skills', title: 'Skills', hint: 'Each SKILL.md is a skill: its description decides when it is used.' },
  { group: 'commands', title: 'Commands', hint: 'Each file is a slash command whose text becomes the prompt.' },
  { group: 'memory', title: 'Memory', hint: 'Auto memory the engine loaded this session.' },
]

export type FolderGroup = 'output-styles' | 'agents' | 'rules' | 'skills' | 'commands'

export const NEW_KINDS: readonly {
  value: string
  label: string
  group: PromptEditorGroup
  scope: PromptEditorScope
}[] = [
  { value: 'output-style:user', label: 'Output style, every project', group: 'output-styles', scope: 'user' },
  { value: 'output-style:project', label: 'Output style, this project', group: 'output-styles', scope: 'project' },
  { value: 'agent:user', label: 'Agent, every project', group: 'agents', scope: 'user' },
  { value: 'agent:project', label: 'Agent, this project', group: 'agents', scope: 'project' },
  { value: 'rule:user', label: 'Rule, every project', group: 'rules', scope: 'user' },
  { value: 'rule:project', label: 'Rule, this project', group: 'rules', scope: 'project' },
  { value: 'skill:user', label: 'Skill, every project', group: 'skills', scope: 'user' },
  { value: 'skill:project', label: 'Skill, this project', group: 'skills', scope: 'project' },
  { value: 'command:user', label: 'Slash command, every project', group: 'commands', scope: 'user' },
  { value: 'command:project', label: 'Slash command, this project', group: 'commands', scope: 'project' },
]

const FOLDERS: Record<FolderGroup, string> = {
  'output-styles': 'output-styles',
  agents: 'agents',
  rules: 'rules',
  skills: 'skills',
  commands: 'commands',
}

export function asFolderGroup(group: PromptEditorGroup): FolderGroup | null {
  return group in FOLDERS ? (group as FolderGroup) : null
}

/** Where a new file of this kind goes: a skill is a folder holding SKILL.md. */
export function newFilePath(where: PromptEditorPlaces, group: FolderGroup, scope: PromptEditorScope, name: string): string {
  const folder = folderOf(where, group, scope)

  return group === 'skills' ? `${folder}/${name}/SKILL.md` : `${folder}/${name}.md`
}

export async function places($: EngineInterface): Promise<PromptEditorPlaces> {
  const home = (await $.env.get('HOME')) ?? ''
  const configured = await $.env.get('CLAUDE_CONFIG_DIR')
  const config = configured !== undefined && configured !== '' ? configured : `${home}/.claude`
  const root = await $.session.root()

  return { home, config, root }
}

export function shortPath(where: PromptEditorPlaces, path: string): string {
  if (where.home !== '' && path.startsWith(`${where.home}/`)) {
    return `~${path.slice(where.home.length)}`
  }

  return path
}

export function folderOf(where: PromptEditorPlaces, group: FolderGroup, scope: PromptEditorScope): string {
  const base = scope === 'user' ? where.config : `${where.root}/.claude`

  return `${base}/${FOLDERS[group]}`
}

// Paths typed after /prompt-editor have no tier attached, so the group and
// scope shown in the editor come from where the file sits.
export function classify(
  where: PromptEditorPlaces,
  path: string,
): { group: PromptEditorGroup; scope: PromptEditorScope } {
  const group: PromptEditorGroup = path.includes('/output-styles/')
    ? 'output-styles'
    : path.includes('/agents/')
      ? 'agents'
      : path.includes('/rules/')
        ? 'rules'
        : path.includes('/skills/')
          ? 'skills'
          : path.includes('/commands/')
            ? 'commands'
            : path.includes('/memory/')
              ? 'memory'
              : 'instructions'
  const scope: PromptEditorScope =
    group === 'memory'
      ? 'memory'
      : path.endsWith('/CLAUDE.local.md')
        ? 'local'
        : path.startsWith(`${where.config}/`)
          ? 'user'
          : 'project'

  return { group, scope }
}

export function resolvePath(where: PromptEditorPlaces, typed: string): string {
  if (typed === '~' || typed.startsWith('~/')) {
    return `${where.home}${typed.slice(1)}`
  }

  return typed.startsWith('/') ? typed : `${where.root}/${typed}`
}

function scopeOfKind(kind: string): PromptEditorScope {
  return kind === 'managed' || kind === 'user' || kind === 'project' || kind === 'local' || kind === 'memory'
    ? kind
    : 'project'
}

type Candidate = { path: string; group: PromptEditorGroup; scope: PromptEditorScope }

export async function scan(
  $: EngineInterface,
  where: PromptEditorPlaces,
  loaded: readonly PromptEditorLoaded[],
): Promise<PromptEditorFile[]> {
  const candidates: Candidate[] = [
    { path: `${where.config}/CLAUDE.md`, group: 'instructions', scope: 'user' },
    { path: `${where.root}/CLAUDE.md`, group: 'instructions', scope: 'project' },
    { path: `${where.root}/.claude/CLAUDE.md`, group: 'instructions', scope: 'project' },
    { path: `${where.root}/CLAUDE.local.md`, group: 'instructions', scope: 'local' },
  ]

  // The engine also reads CLAUDE.md files in every folder above the project
  // root; ancestors() walks them the same way it does.
  const above = await $.fs.ancestors({ names: ['CLAUDE.md', 'CLAUDE.local.md'] }).catch(() => [])
  for (const found of above) {
    candidates.push({
      path: `${found.dir.replace(/\/$/, '')}/${found.name}`,
      group: 'instructions',
      scope: found.name === 'CLAUDE.local.md' ? 'local' : 'project',
    })
  }

  for (const file of loaded) {
    const scope = scopeOfKind(file.kind)
    candidates.push({ path: file.path, group: scope === 'memory' ? 'memory' : 'instructions', scope })
  }

  for (const group of ['output-styles', 'agents', 'rules', 'skills', 'commands'] as const) {
    for (const scope of ['user', 'project'] as const) {
      const folder = folderOf(where, group, scope)
      const entries = await $.fs.list(folder).catch(() => [])
      for (const entry of entries) {
        if (group === 'skills') {
          if (entry.kind === 'dir' && (await $.fs.exists(`${folder}/${entry.name}/SKILL.md`).catch(() => false))) {
            candidates.push({ path: `${folder}/${entry.name}/SKILL.md`, group, scope })
          }
        } else if (entry.kind === 'file' && entry.name.endsWith('.md')) {
          candidates.push({ path: `${folder}/${entry.name}`, group, scope })
        }
      }
    }
  }

  const loadedPaths = new Set(loaded.map(file => file.path))
  const seen = new Set<string>()
  const files: PromptEditorFile[] = []
  for (const candidate of candidates) {
    if (seen.has(candidate.path)) {
      continue
    }
    seen.add(candidate.path)
    const stat = await $.fs.stat(candidate.path).catch(() => undefined)
    files.push({
      ...candidate,
      label: shortPath(where, candidate.path),
      isOnDisk: stat?.kind === 'file',
      isLoaded: loadedPaths.has(candidate.path),
      size: stat?.kind === 'file' ? stat.size : 0,
    })
  }

  return files
}

export function slugName(typed: string): string {
  return typed
    .trim()
    .toLowerCase()
    .replace(/\.md$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function template(group: PromptEditorGroup, name: string): string {
  if (group === 'output-styles') {
    return [
      '---',
      `name: ${name}`,
      'description: One line shown in the output style picker',
      'keep-coding-instructions: true',
      '---',
      '',
      'Instructions for how Claude answers in this style.',
      '',
    ].join('\n')
  }

  if (group === 'agents') {
    return [
      '---',
      `name: ${name}`,
      'description: When Claude should hand work to this agent',
      '---',
      '',
      'The system prompt this agent runs with.',
      '',
    ].join('\n')
  }

  if (group === 'skills') {
    return [
      '---',
      `name: ${name}`,
      'description: What the skill does and when Claude should use it',
      '---',
      '',
      'The instructions Claude follows when the skill runs.',
      '',
    ].join('\n')
  }

  if (group === 'commands') {
    return [
      '---',
      'description: One line shown in the slash command list',
      'argument-hint: [what to type after the command]',
      '---',
      '',
      'The prompt this command sends. $ARGUMENTS stands for what was typed after it.',
      '',
    ].join('\n')
  }

  return [`# ${name}`, '', 'Rules Claude follows in this project.', ''].join('\n')
}

// One folder of saved copies per edited file, named from its full path so two
// CLAUDE.md files in different projects never share a history.
export function backupFolder(where: PromptEditorPlaces, path: string): string {
  const slug = path.replace(/^\/+/, '').replace(/[^A-Za-z0-9._-]+/g, '_')

  return `${where.config}/prompt-editor/history/${slug}`
}

export function backupName(nowMs: number): string {
  return `${new Date(nowMs).toISOString().replace(/[:.]/g, '-')}.md`
}

export function backupLabel(name: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name)

  return match === null ? name : `${match[1]} ${match[2]}:${match[3]}:${match[4]} UTC`
}

export function sizeLabel(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

// Four characters a token is the usual rough rate for English prose; the
// pane labels it "about" because the real count depends on the tokenizer.
export function tokenLabel(chars: number): string {
  return `about ${Math.ceil(chars / 4)} tokens`
}
