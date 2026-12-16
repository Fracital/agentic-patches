import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PromptEditorBlock, PromptEditorLoaded } from '../types'
import { listProfiles, loadLayers, loadProfile, openFile, refreshFiles, wherePlaces } from './actions'
import { classify, resolvePath, shortPath, slugName } from './catalog'
import {
  ATTRIBUTION_KINDS,
  applyTool,
  composeRows,
  configJson,
  contextRows,
  effectiveConfig,
  fullText,
  isEmpty,
  migrate,
  sentSections,
} from './config'
import type { ComposedRow } from './config'
import { glance, pane } from './views'

// Each file that reads or writes a value declares its atom itself: the
// engine reads state only through atoms made in the file that uses them.
const attributionBase = atom({ plugin: 'prompt-editor', key: 'attributionBase' } as const, {}, {
  shape: 'attribution-1',
})
const contextBase = atom({ plugin: 'prompt-editor', key: 'contextBase' } as const, [], { shape: 'blocks-1' })
const loaded = atom({ plugin: 'prompt-editor', key: 'loaded' } as const, [], { shape: 'loaded-1' })
const toolBase = atom({ plugin: 'prompt-editor', key: 'toolBase' } as const, {}, { shape: 'tools-1' })

const PANE = 'prompt-editor'
const TITLE = 'System prompt'
const PLUGIN = 'prompt-editor'

function mergeLoaded(
  current: readonly PromptEditorLoaded[],
  incoming: readonly PromptEditorLoaded[],
): PromptEditorLoaded[] | null {
  const known = new Set(current.map(file => file.path))
  const added = incoming.filter(file => !known.has(file.path))

  return added.length === 0 ? null : [...current, ...added]
}

function sameBlocks(a: readonly PromptEditorBlock[], b: readonly PromptEditorBlock[]): boolean {
  return a.length === b.length && a.every((one, index) => one.name === b[index]?.name && one.text === b[index]?.text)
}

/** The composed sections with every edit applied, for the listing tool and command. */
async function currentRows($: EngineInterface): Promise<ComposedRow[]> {
  const composed = await $.prompt.compose()

  return composeRows(
    composed.sections.map(one => ({ id: one.id, scope: one.scope, text: one.text })),
    await effectiveConfig($),
  )
}

function rowState(row: ComposedRow): string {
  if (row.isCustom) {
    return row.sent === null ? 'yours, off' : 'yours'
  }
  if (row.sent === null) {
    return 'left out'
  }

  return row.edit === undefined ? 'engine text' : `edited (${row.edit.mode})`
}

function listing(rows: readonly ComposedRow[]): string {
  return rows
    .map(row => {
      const text = row.sent ?? row.base
      const first = text.split('\n').find(line => line.trim() !== '') ?? ''
      const flags = `${row.scope}, ${text.length} chars, ${rowState(row)}${row.isAddOnly ? ', add-only' : ''}`

      return `${row.id} (${flags}): ${first.slice(0, 100)}`
    })
    .join('\n')
}

function rowText(rows: readonly ComposedRow[], id: string): string {
  const row = rows.find(one => one.id === id)

  return row === undefined ? `No section has the id ${id}.` : (row.sent ?? row.base)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-editor',
      description: 'Edit the system prompt, context blocks, tool descriptions and instruction files',
      argumentHint: '[file path | --sections [id] | --full | --profile name]',
    })
    // The listing tool is a convenience: a host that refuses it must not keep
    // the pane, the command and the edits from loading.
    await $.tool
      .register({
        name: 'prompt_sections',
        description:
          "Lists the system prompt's sections as this session composes them now, with the prompt-editor mod's edits applied: id, scope, size, whether the section is add-only (it holds safety rules), whether it is edited, left out or the person's own, and its first line. Pass `id` for one section's full text. Read only.",
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: 'A section id from the list' } },
        },
      })
      .catch(() => undefined)
    // 0.1 kept section edits under `edits` and one added section under
    // `extra`; they move into `config` once, the old keys left as they were.
    if ((await $.store.get('config')) === undefined) {
      const moved = migrate(await $.store.get('edits'), await $.store.get('extra'))
      if (!isEmpty(moved)) {
        await $.store.set('config', moved)
      }
    }
    await loadLayers($).catch(() => undefined)
    await refreshFiles($).catch(() => undefined)
    await listProfiles($).catch(() => undefined)
    // Opens by itself once, the first time the mod loads, so the pane is
    // found; after that /prompt-editor opens it.
    if ((await $.store.get('introduced')) !== true) {
      await $.store.set('introduced', true)
      void $.ui.open({ id: PANE, title: TITLE })
    }

    return next(e)
  })

  on('command.run', { command: 'prompt-editor' }, async ($, e) => {
    const typed = e.args.trim()
    const [flag = '', ...rest] = typed.split(/\s+/)
    const value = rest.join(' ')
    // These print without opening the pane, so `claude -p "/prompt-editor --sections"`
    // shows what a session sends and `--profile` switches from any terminal.
    if (flag === '--sections') {
      const rows = await currentRows($)

      return { text: value === '' ? listing(rows) : rowText(rows, value) }
    }
    if (flag === '--full') {
      return { text: fullText(await currentRows($)) }
    }
    if (flag === '--config') {
      return { text: configJson(await effectiveConfig($)) }
    }
    if (flag === '--profile') {
      const name = slugName(value)
      const where = await wherePlaces($)
      const path = `${where.config}/prompt-editor/profiles/${name}.json`
      if (name === '' || !(await $.fs.exists(path))) {
        return { text: `No profile named "${value}" in ${shortPath(where, `${where.config}/prompt-editor/profiles`)}.` }
      }

      return { text: await loadProfile($, { name, path }) }
    }
    await $.ui.open({ id: PANE, title: TITLE })
    if (typed === '') {
      await refreshFiles($)
      await loadLayers($)

      return { text: 'System prompt editor opened.' }
    }
    const where = await wherePlaces($)
    const path = resolvePath(where, typed)
    await openFile($, { path, label: shortPath(where, path), ...classify(where, path) }, false)

    return { text: `Opened ${shortPath(where, path)} in the system prompt editor.` }
  })

  on('prompt.context', async ($, e, next) => {
    const result = await next(e)
    const list = result.instructionFiles ?? e.instructionFiles
    if (list !== undefined && list.length > 0) {
      const merged = mergeLoaded(
        await read($, loaded),
        list.map(file => ({ path: file.path, kind: file.kind })),
      )
      if (merged !== null) {
        await update($, loaded, () => merged)
        await refreshFiles($).catch(() => undefined)
      }
    }
    const base = result.blocks.map(block => ({ name: block.name, text: block.text }))
    if (!sameBlocks(await read($, contextBase), base)) {
      await update($, contextBase, () => base)
    }
    const rows = contextRows(base, await effectiveConfig($))
    const blocks = rows.flatMap(row => (row.sent === null ? [] : [{ name: row.name, text: row.sent }]))
    const isChanged = !sameBlocks(blocks, base)

    // Left out, the instruction files from below stand; they stay right
    // while claudeMd's text is the engine's own.
    return isChanged ? { blocks } : result
  })

  on('prompt.compose', async ($, e, next) => {
    // The pane composes through this same event to read the engine's own
    // sections, the bases every edit is made against.
    if (next.origin.plugin === PLUGIN) {
      return next(e)
    }
    const composed = await next(e)
    // --bare asks for the one-line prompt, so it is sent as the engine wrote it.
    if (e.traits.includes('bare')) {
      return composed
    }
    const rows = composeRows(
      composed.sections.map(one => ({ id: one.id, scope: one.scope, text: one.text })),
      await effectiveConfig($),
    )

    return { sections: sentSections(rows) }
  })

  on('tool.describe', async ($, e, next) => {
    const result = await next(e)
    const known = await read($, toolBase)
    if (known[e.tool] !== result.description) {
      await update($, toolBase, map => ({ ...map, [e.tool]: result.description }))
    }
    const description = applyTool(e.tool, result.description, await effectiveConfig($))

    return description === result.description ? result : { ...result, description }
  })

  on('attribution.text', async ($, e, next) => {
    const result = await next(e)
    const kind = ATTRIBUTION_KINDS.find(one => one === e.kind)
    if (kind === undefined) {
      return result
    }
    const known = await read($, attributionBase)
    if (known[kind] !== result.text) {
      await update($, attributionBase, map => ({ ...map, [kind]: result.text }))
    }
    const mine = (await effectiveConfig($)).attribution[kind]

    return mine === undefined ? result : { text: mine }
  })

  // A RegExp, since the tool's literal name is typed only once a load has
  // listed the tool, and the first load is the one that registers it.
  on('tool.run', { tool: /^mcp__prompt-editor__prompt_sections$/ }, async ($, e) => {
    const asked = (e as unknown as Record<string, unknown>).id
    const rows = await currentRows($)
    if (typeof asked === 'string' && asked !== '') {
      const text = rowText(rows, asked)

      return { result: { id: asked, text }, text }
    }
    const sections = rows.map(row => ({
      id: row.id,
      scope: row.scope,
      chars: (row.sent ?? row.base).length,
      state: rowState(row),
      isAddOnly: row.isAddOnly,
    }))

    return { result: { sections }, text: listing(rows) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Code, Input, Select, Text } = $.ui.resolve(e)
    const ctx = {
      els: { Box, Button, Code, Input, Select, Text },
      rows: e.props.scroll.bodyRows,
      surface: e.surface,
    }

    return e.props.placement === 'widget' ? glance($, ctx) : pane($, ctx)
  })
}
