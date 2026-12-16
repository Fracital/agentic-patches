import type { EngineInterface } from 'claude-code'

import type {
  PromptEditorAttributionKind,
  PromptEditorBlock,
  PromptEditorBlockEdit,
  PromptEditorConfig,
  PromptEditorCustom,
  PromptEditorEdit,
  PromptEditorSection,
} from '../types'
import { applyEdit, isGuarded, readEdits } from './sections'

export const OWN_PREFIX = 'prompt-editor:'
export const PROJECT_FILE = '.claude/prompt-editor.json'
export const ATTRIBUTION_KINDS: readonly PromptEditorAttributionKind[] = ['commit', 'pr']

// The engine sends its own copy of these blocks whatever a hook answers, so
// the editor shows them read only instead of saving edits that do nothing.
export const ENGINE_OWNED_BLOCKS: ReadonlySet<string> = new Set(['gitStatus', 'currentDate'])

export function emptyConfig(): PromptEditorConfig {
  return { version: 1, sections: {}, custom: [], order: [], context: {}, contextCustom: [], tools: {}, attribution: {} }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readCustom(value: unknown): PromptEditorCustom[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()

  return value.flatMap(item => {
    const one = record(item)
    if (
      one === null ||
      typeof one.id !== 'string' ||
      one.id === '' ||
      seen.has(one.id) ||
      typeof one.text !== 'string' ||
      typeof one.isOn !== 'boolean'
    ) {
      return []
    }
    seen.add(one.id)

    return [{ id: one.id, title: typeof one.title === 'string' ? one.title : one.id, text: one.text, isOn: one.isOn }]
  })
}

function readBlockEdits(value: unknown): Record<string, PromptEditorBlockEdit> {
  const out: Record<string, PromptEditorBlockEdit> = {}
  for (const [name, edit] of Object.entries(record(value) ?? {})) {
    const one = record(edit)
    if (one?.mode === 'drop') {
      out[name] = { mode: 'drop' }
    } else if (one?.mode === 'replace' && typeof one.text === 'string') {
      out[name] = { mode: 'replace', text: one.text }
    }
  }

  return out
}

/** Reads a config from the store or a JSON file, dropping whatever does not fit. */
export function readConfig(value: unknown): PromptEditorConfig {
  const raw = record(value) ?? {}
  const attribution: PromptEditorConfig['attribution'] = {}
  const rawAttribution = record(raw.attribution) ?? {}
  for (const kind of ATTRIBUTION_KINDS) {
    const text = rawAttribution[kind]
    if (typeof text === 'string') {
      attribution[kind] = text
    }
  }

  return {
    version: 1,
    sections: readEdits(raw.sections),
    custom: readCustom(raw.custom).map(one => ({
      ...one,
      id: one.id.startsWith(OWN_PREFIX) ? one.id : `${OWN_PREFIX}${one.id}`,
    })),
    order: Array.isArray(raw.order) ? raw.order.filter((id): id is string => typeof id === 'string') : [],
    context: readBlockEdits(raw.context),
    contextCustom: readCustom(raw.contextCustom),
    tools: readEdits(raw.tools),
    attribution,
  }
}

export function isEmpty(config: PromptEditorConfig): boolean {
  return (
    Object.keys(config.sections).length === 0 &&
    config.custom.length === 0 &&
    config.order.length === 0 &&
    Object.keys(config.context).length === 0 &&
    config.contextCustom.length === 0 &&
    Object.keys(config.tools).length === 0 &&
    Object.keys(config.attribution).length === 0
  )
}

export function countEntries(config: PromptEditorConfig): number {
  return (
    Object.keys(config.sections).length +
    config.custom.length +
    (config.order.length > 0 ? 1 : 0) +
    Object.keys(config.context).length +
    config.contextCustom.length +
    Object.keys(config.tools).length +
    Object.keys(config.attribution).length
  )
}

function mergeCustom(base: readonly PromptEditorCustom[], over: readonly PromptEditorCustom[]): PromptEditorCustom[] {
  const ids = new Set(over.map(one => one.id))

  return [...base.filter(one => !ids.has(one.id)), ...over]
}

/** The project layer wins per key over the one kept for every project. */
export function mergeConfig(global: PromptEditorConfig, project: PromptEditorConfig | null): PromptEditorConfig {
  if (project === null) {
    return global
  }

  return {
    version: 1,
    sections: { ...global.sections, ...project.sections },
    custom: mergeCustom(global.custom, project.custom),
    order: project.order.length > 0 ? project.order : global.order,
    context: { ...global.context, ...project.context },
    contextCustom: mergeCustom(global.contextCustom, project.contextCustom),
    tools: { ...global.tools, ...project.tools },
    attribution: { ...global.attribution, ...project.attribution },
  }
}

// Before 0.2.0 the store held `edits` (section edits) and `extra` (one added
// section); both become part of the config the first time 0.2.0 loads.
export function migrate(edits: unknown, extra: unknown): PromptEditorConfig {
  const config = emptyConfig()
  config.sections = readEdits(edits)
  const old = record(extra)
  if (old !== null && typeof old.text === 'string' && old.text.trim() !== '') {
    config.custom.push({ id: `${OWN_PREFIX}extra`, title: 'Extra', text: old.text, isOn: old.isOn === true })
  }

  return config
}

export async function projectPath($: EngineInterface): Promise<string> {
  return `${await $.session.root()}/${PROJECT_FILE}`
}

export async function readProject($: EngineInterface): Promise<PromptEditorConfig | null> {
  const path = await projectPath($)
  if (!(await $.fs.exists(path).catch(() => false))) {
    return null
  }
  const text = await $.fs.read(path).catch(() => '')
  try {
    return readConfig(JSON.parse(text))
  } catch {
    return null
  }
}

// A thread's first request describes every tool, a few hundred with MCP
// servers attached, and each description reads the config: one read a second
// serves them all. Writes made here forget it at once; another session's
// edit counts within the second.
const FRESH_MS = 1000
let cached: { at: number; config: PromptEditorConfig } | null = null

export function forgetConfig(): void {
  cached = null
}

/** The config every hook applies: the project file merged over the store's. */
export async function effectiveConfig($: EngineInterface): Promise<PromptEditorConfig> {
  const now = await $.clock.now()
  if (cached !== null && now - cached.at < FRESH_MS && now >= cached.at) {
    return cached.config
  }
  const global = readConfig(await $.store.get('config'))
  const config = mergeConfig(global, await readProject($))
  cached = { at: now, config }

  return config
}

export function configJson(config: PromptEditorConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`
}

export type ComposedRow = {
  id: string
  scope: 'shared' | 'session'
  title: string
  /** The engine's text, or the custom section's own. */
  base: string
  /** What is sent; null when it is left out (an engine section dropped, a custom one off). */
  sent: string | null
  isCustom: boolean
  isAddOnly: boolean
  edit: PromptEditorEdit | undefined
}

// Puts the rows in the order the person chose. A row the order does not name
// (a section a newer build added) stays right behind the row it followed in
// the engine's list. Every shared row stays ahead of every session row: the
// engine places the prompt cache boundary between them.
export function ordered<T extends { id: string; scope: 'shared' | 'session' }>(
  rows: readonly T[],
  order: readonly string[],
): T[] {
  const rank = new Map(order.map((id, index) => [id, index]))
  let last = -1
  const keyed = rows.map((row, index) => {
    const own = rank.get(row.id)
    if (own !== undefined) {
      last = own
    }

    return { row, key: own ?? last, isRanked: own !== undefined ? 0 : 1, index }
  })
  keyed.sort((a, b) => a.key - b.key || a.isRanked - b.isRanked || a.index - b.index)
  const sorted = keyed.map(one => one.row)

  return [...sorted.filter(row => row.scope === 'shared'), ...sorted.filter(row => row.scope === 'session')]
}

export function composeRows(engine: readonly PromptEditorSection[], config: PromptEditorConfig): ComposedRow[] {
  const rows: ComposedRow[] = engine.map(one => {
    const edit = config.sections[one.id]

    return {
      id: one.id,
      scope: one.scope,
      title: one.id,
      base: one.text,
      sent: applyEdit(one.text, edit),
      isCustom: false,
      isAddOnly: isGuarded(one.text, one.id),
      edit,
    }
  })
  const engineIds = new Set(engine.map(one => one.id))
  for (const own of config.custom) {
    if (engineIds.has(own.id)) {
      continue
    }
    rows.push({
      id: own.id,
      scope: 'session',
      title: own.title,
      base: own.text,
      sent: own.isOn && own.text.trim() !== '' ? own.text : null,
      isCustom: true,
      isAddOnly: false,
      edit: undefined,
    })
  }

  return ordered(rows, config.order)
}

export function sentSections(rows: readonly ComposedRow[]): { id: string; text: string; scope: 'shared' | 'session' }[] {
  return rows.flatMap(row => (row.sent === null ? [] : [{ id: row.id, text: row.sent, scope: row.scope }]))
}

export function fullText(rows: readonly ComposedRow[]): string {
  return sentSections(rows)
    .map(one => one.text)
    .join('\n\n')
}

/** Moves a row one place within its own scope; answers the new order, or null at the edge. */
export function moved(rows: readonly ComposedRow[], id: string, step: -1 | 1): string[] | null {
  const index = rows.findIndex(row => row.id === id)
  const row = rows[index]
  if (row === undefined) {
    return null
  }
  let other = index + step
  while (other >= 0 && other < rows.length && rows[other]?.scope !== row.scope) {
    other += step
  }
  const swap = rows[other]
  if (swap === undefined || swap.scope !== row.scope) {
    return null
  }
  const ids = rows.map(one => one.id)
  ids[index] = swap.id
  ids[other] = row.id

  return ids
}

export type ContextRow = {
  name: string
  base: string
  sent: string | null
  isCustom: boolean
  isEngineOwned: boolean
  edit: PromptEditorBlockEdit | undefined
}

export function contextRows(base: readonly PromptEditorBlock[], config: PromptEditorConfig): ContextRow[] {
  const rows: ContextRow[] = base.map(block => {
    const edit = config.context[block.name]
    const isEngineOwned = ENGINE_OWNED_BLOCKS.has(block.name)
    const sent =
      edit === undefined || isEngineOwned ? block.text : edit.mode === 'drop' ? null : edit.text

    return { name: block.name, base: block.text, sent, isCustom: false, isEngineOwned, edit }
  })
  const names = new Set(base.map(block => block.name))
  for (const own of config.contextCustom) {
    if (names.has(own.id)) {
      continue
    }
    rows.push({
      name: own.id,
      base: own.text,
      sent: own.isOn && own.text.trim() !== '' ? own.text : null,
      isCustom: true,
      isEngineOwned: false,
      edit: undefined,
    })
  }

  return rows
}

export function applyTool(tool: string, description: string, config: PromptEditorConfig): string {
  const edit = config.tools[tool]
  // A stored edit names its tool; one moved under another key by hand does
  // not reach a tool whose safety text it was never checked against.
  if (edit === undefined || edit.id !== tool) {
    return description
  }

  return applyEdit(description, edit) ?? description
}
