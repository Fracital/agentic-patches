import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type {
  PromptEditorAttributionKind,
  PromptEditorBackup,
  PromptEditorConfig,
  PromptEditorCustom,
  PromptEditorEdit,
  PromptEditorFile,
  PromptEditorLayer,
  PromptEditorOpen,
  PromptEditorProfile,
  PromptEditorSection,
} from '../types'
import {
  NEW_KINDS,
  asFolderGroup,
  backupFolder,
  backupLabel,
  backupName,
  newFilePath,
  places,
  scan,
  shortPath,
  slugName,
  template,
} from './catalog'
import {
  OWN_PREFIX,
  PROJECT_FILE,
  applyTool,
  composeRows,
  configJson,
  contextRows,
  emptyConfig,
  forgetConfig,
  mergeConfig,
  moved,
  projectPath,
  readConfig,
  readProject,
} from './config'
import { applyEdit, insertionsOf, isGuarded } from './sections'
import { errorText, go, say } from './state'

// Each file that reads or writes a value declares its atom itself: the
// engine reads state only through atoms made in the file that uses them.
const attributionBase = atom({ plugin: 'prompt-editor', key: 'attributionBase' } as const, {}, {
  shape: 'attribution-1',
})
const backups = atom({ plugin: 'prompt-editor', key: 'backups' } as const, [], { shape: 'backups-1' })
const contextBase = atom({ plugin: 'prompt-editor', key: 'contextBase' } as const, [], { shape: 'blocks-1' })
const draft = atom({ plugin: 'prompt-editor', key: 'draft' } as const, null, { shape: 'draft-1' })
const files = atom({ plugin: 'prompt-editor', key: 'files' } as const, [], { shape: 'files-2' })
const globalConfig = atom({ plugin: 'prompt-editor', key: 'globalConfig' } as const, emptyConfig(), {
  shape: 'config-1',
})
const layer = atom({ plugin: 'prompt-editor', key: 'layer' } as const, 'global')
const loaded = atom({ plugin: 'prompt-editor', key: 'loaded' } as const, [], { shape: 'loaded-1' })
const newKind = atom({ plugin: 'prompt-editor', key: 'newKind' } as const, 'output-style:user')
const newName = atom({ plugin: 'prompt-editor', key: 'newName' } as const, '')
const open = atom({ plugin: 'prompt-editor', key: 'open' } as const, null, { shape: 'open-2' })
const placesNow = atom({ plugin: 'prompt-editor', key: 'places' } as const, null, { shape: 'places-1' })
const profileName = atom({ plugin: 'prompt-editor', key: 'profileName' } as const, '')
const profiles = atom({ plugin: 'prompt-editor', key: 'profiles' } as const, [], { shape: 'profiles-1' })
const projectConfig = atom({ plugin: 'prompt-editor', key: 'projectConfig' } as const, null, {
  shape: 'config-1',
})
const prompt = atom({ plugin: 'prompt-editor', key: 'prompt' } as const, null, { shape: 'prompt-2' })
const toolBase = atom({ plugin: 'prompt-editor', key: 'toolBase' } as const, {}, { shape: 'tools-1' })
const view = atom({ plugin: 'prompt-editor', key: 'view' } as const, 'files')

const AFTER_SAVE: Record<PromptEditorFile['group'], string> = {
  instructions: 'New sessions load it; a running one keeps what it loaded at its start.',
  'output-styles': 'New sessions read it; outputStyle in settings picks the active style.',
  agents: 'New sessions list it as a subagent type.',
  rules: 'New sessions load it with the other instruction files.',
  skills: 'New sessions list the skill.',
  commands: 'New sessions list the command.',
  memory: 'New sessions load it.',
}

export const SECTIONS_TAKE_EFFECT = 'New sessions send it; this one after /clear or its next compaction.'
const CONTEXT_TAKES_EFFECT = 'New conversations get it; this one after /clear or a compaction.'
const TOOLS_TAKE_EFFECT = 'New conversations get it; this one after /clear or a compaction.'

// ---------------------------------------------------------------- places, files

export async function wherePlaces($: EngineInterface) {
  const known = await read($, placesNow)
  if (known !== null) {
    return known
  }
  const found = await places($)
  await update($, placesNow, () => found)

  return found
}

export async function refreshFiles($: EngineInterface): Promise<void> {
  const where = await places($)
  await update($, placesNow, () => where)
  const list = await scan($, where, await read($, loaded))
  await update($, files, () => list)
}

export function isDirty(file: PromptEditorOpen | null): boolean {
  return file !== null && file.draft !== file.saved
}

export async function openFile(
  $: EngineInterface,
  target: Pick<PromptEditorFile, 'path' | 'label' | 'group' | 'scope'>,
  isDiscarding: boolean,
  missingText = '',
): Promise<void> {
  const current = await read($, open)
  if (!isDiscarding && isDirty(current) && current?.path !== target.path) {
    await update($, view, () => 'edit')
    await say($, `Save or revert ${current?.label ?? 'the open file'} before opening another.`)

    return
  }
  if (!isDiscarding && current?.path === target.path) {
    await go($, 'edit')

    return
  }
  try {
    const stat = await $.fs.stat(target.path).catch(() => undefined)
    const isFile = stat?.kind === 'file'
    const text = isFile ? await $.fs.read(target.path) : ''
    await update($, open, () => ({
      path: target.path,
      label: target.label,
      group: target.group,
      scope: target.scope,
      saved: text,
      draft: isFile ? text : missingText,
      mtimeMs: isFile ? stat.mtimeMs : 0,
      diskMtimeMs: null,
    }))
    await update($, view, () => 'edit')
    await say($, isFile ? '' : 'Not on disk yet: Save creates it.')
  } catch (error) {
    await say($, `Could not open ${target.label}: ${errorText(error)}`)
  }
}

export async function setFileDraft($: EngineInterface, path: string, text: string): Promise<void> {
  await update($, open, file => (file !== null && file.path === path ? { ...file, draft: text } : file))
}

async function keepCopy($: EngineInterface, path: string, text: string): Promise<void> {
  const where = await wherePlaces($)
  await $.fs.write(`${backupFolder(where, path)}/${backupName(await $.clock.now())}`, text)
}

export async function saveFile($: EngineInterface, isOverwriting: boolean): Promise<void> {
  const file = await read($, open)
  if (file === null) {
    return
  }
  try {
    const stat = await $.fs.stat(file.path).catch(() => undefined)
    const diskMtimeMs = stat?.kind === 'file' ? stat.mtimeMs : 0
    // Another session or an editor may have written the file since it was
    // opened here; saving over that silently would lose their change.
    if (!isOverwriting && diskMtimeMs !== file.mtimeMs) {
      await update($, open, now => (now !== null && now.path === file.path ? { ...now, diskMtimeMs } : now))
      await say($, 'Not saved: the file changed on disk after you opened it.')

      return
    }
    if (stat?.kind === 'file') {
      const before = await $.fs.read(file.path)
      if (before !== file.draft) {
        await keepCopy($, file.path, before)
      }
    }
    await $.fs.write(file.path, file.draft)
    forgetConfig()
    const after = await $.fs.stat(file.path)
    await update($, open, now =>
      now !== null && now.path === file.path
        ? { ...now, saved: file.draft, mtimeMs: after.mtimeMs, diskMtimeMs: null }
        : now,
    )
    if (file.path === (await projectPath($))) {
      await update($, projectConfig, () => readProjectText(file.draft))
      await say($, `Saved ${file.label}. Hooks read it at once; sections reach a running session after /clear.`)
    } else if (file.path.endsWith('.json')) {
      await say($, `Saved ${file.label}. Load it under Profiles to apply it.`)
    } else {
      await say($, `Saved ${file.label}. ${AFTER_SAVE[file.group]}`)
    }
    await refreshFiles($)
  } catch (error) {
    await say($, `Could not save ${file.label}: ${errorText(error)}`)
  }
}

function readProjectText(text: string): PromptEditorConfig | null {
  try {
    return readConfig(JSON.parse(text))
  } catch {
    return null
  }
}

export async function showHistory($: EngineInterface): Promise<void> {
  const file = await read($, open)
  if (file === null) {
    return
  }
  const folder = backupFolder(await wherePlaces($), file.path)
  const entries = await $.fs.list(folder).catch(() => [])
  const list: PromptEditorBackup[] = entries
    .filter(entry => entry.kind === 'file' && entry.name.endsWith('.md'))
    .sort((a, b) => b.name.localeCompare(a.name))
    .map(entry => ({ path: `${folder}/${entry.name}`, name: entry.name, size: entry.size }))
  await update($, backups, () => list)
  await go($, 'history')
}

export async function loadBackup($: EngineInterface, backup: PromptEditorBackup): Promise<void> {
  const file = await read($, open)
  if (file === null) {
    return
  }
  try {
    const text = await $.fs.read(backup.path)
    await setFileDraft($, file.path, text)
    await update($, view, () => 'edit')
    await say($, `Loaded the copy from ${backupLabel(backup.name)}. Save writes it back.`)
  } catch (error) {
    await say($, `Could not read that copy: ${errorText(error)}`)
  }
}

export async function closeFile($: EngineInterface): Promise<void> {
  if (isDirty(await read($, open))) {
    await say($, 'Save or revert first: Close keeps unsaved text.')

    return
  }
  await update($, open, () => null)
  await go($, 'files')
}

export async function createFile($: EngineInterface, typed: string): Promise<void> {
  const name = slugName(typed)
  const kindValue = await read($, newKind)
  const kind = NEW_KINDS.find(one => one.value === kindValue) ?? NEW_KINDS[0]
  const group = kind === undefined ? null : asFolderGroup(kind.group)
  if (kind === undefined || group === null) {
    return
  }
  if (name === '') {
    await say($, 'Type a name first: letters, digits and dashes.')

    return
  }
  const where = await wherePlaces($)
  const path = newFilePath(where, group, kind.scope, name)
  if (await $.fs.exists(path)) {
    await openFile($, { path, label: shortPath(where, path), group, scope: kind.scope }, false)
    await say($, `${shortPath(where, path)} already exists, so it is open as it is.`)

    return
  }
  const current = await read($, open)
  if (isDirty(current)) {
    await update($, view, () => 'edit')
    await say($, `Save or revert ${current?.label ?? 'the open file'} before making another.`)

    return
  }
  await update($, open, () => ({
    path,
    label: shortPath(where, path),
    group,
    scope: kind.scope,
    saved: '',
    draft: template(group, name),
    mtimeMs: 0,
    diskMtimeMs: null,
  }))
  await update($, newName, () => '')
  await update($, view, () => 'edit')
  await say($, 'Not on disk yet: Save creates it.')
}

// ---------------------------------------------------------------- config layers

export async function loadLayers($: EngineInterface): Promise<void> {
  const global = readConfig(await $.store.get('config'))
  await update($, globalConfig, () => global)
  const project = await readProject($)
  await update($, projectConfig, () => project)
}

export async function effectiveNow($: EngineInterface): Promise<PromptEditorConfig> {
  return mergeConfig(await read($, globalConfig), await read($, projectConfig))
}

async function otherLayer($: EngineInterface): Promise<PromptEditorConfig | null> {
  return (await read($, layer)) === 'global' ? read($, projectConfig) : read($, globalConfig)
}

/** Applies `change` to the layer being edited and writes it where that layer lives. */
export async function writeLayer(
  $: EngineInterface,
  change: (config: PromptEditorConfig) => PromptEditorConfig,
): Promise<PromptEditorLayer> {
  const target = await read($, layer)
  if (target === 'global') {
    const next = change(readConfig(await $.store.get('config')))
    await $.store.set('config', next)
    await update($, globalConfig, () => next)
  } else {
    const path = await projectPath($)
    const current = await readProject($)
    const next = change(current ?? emptyConfig())
    if (current !== null) {
      await keepCopy($, path, configJson(current))
    }
    await $.fs.write(path, configJson(next))
    await update($, projectConfig, () => next)
  }
  forgetConfig()

  return target
}

function layerLabel(target: PromptEditorLayer): string {
  return target === 'global' ? 'everywhere' : `this project (${PROJECT_FILE})`
}

export async function setLayer($: EngineInterface, value: string): Promise<void> {
  const target: PromptEditorLayer = value === 'project' ? 'project' : 'global'
  await update($, layer, () => target)
  await say($, `Edits now save for ${layerLabel(target)}.`)
}

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const next = { ...map }
  delete next[key]

  return next
}

// ---------------------------------------------------------------- prompt sections

export async function refreshPrompt($: EngineInterface): Promise<void> {
  try {
    // The mod's own compose hook answers its own calls with the engine's
    // sections untouched, so these are the bases every edit is made against.
    const composed = await $.prompt.compose()
    const sections: PromptEditorSection[] = composed.sections.map(one => ({
      id: one.id,
      scope: one.scope,
      text: one.text,
    }))
    const style = await $.settings.read({ key: 'outputStyle' }).catch(() => undefined)
    const at = await $.clock.now()
    await update($, prompt, () => ({
      sections,
      outputStyle: typeof style === 'string' && style !== '' ? style : 'default',
      at,
    }))
    await loadLayers($)
    await say($, '')
  } catch (error) {
    await say($, `Could not compose the system prompt: ${errorText(error)}`)
  }
}

async function engineSection($: EngineInterface, id: string): Promise<PromptEditorSection | undefined> {
  return (await read($, prompt))?.sections.find(one => one.id === id)
}

export async function openSection($: EngineInterface, id: string): Promise<void> {
  const config = await effectiveNow($)
  const own = config.custom.find(one => one.id === id)
  if (own !== undefined) {
    await update($, draft, () => ({ kind: 'custom', id, title: own.title, text: own.text }))
    await go($, 'section')

    return
  }
  const base = await engineSection($, id)
  if (base === undefined) {
    await say($, 'Load sections first.')

    return
  }
  const text = applyEdit(base.text, config.sections[id])
  await update($, draft, () => ({ kind: 'section', id, title: id, text: text ?? base.text }))
  await go($, 'section')
}

export async function setDraftText($: EngineInterface, id: string, text: string): Promise<void> {
  await update($, draft, now => (now !== null && now.id === id ? { ...now, text } : now))
}

// Reads an edit of a section or tool description as what to store: nothing
// when it matches the engine text, added lines for a guarded one, the whole
// text otherwise. A guarded text that lost a line is refused with that line.
function editFor(
  id: string,
  base: string,
  text: string,
  other: PromptEditorEdit | undefined,
): { edit: PromptEditorEdit | null } | { refused: string } {
  const isGuardedText = isGuarded(base, id)
  if (text === base) {
    // The other layer still applies its own edit unless this one says "as the engine wrote it".
    if (other === undefined) {
      return { edit: null }
    }

    return {
      edit: isGuardedText ? { id, mode: 'insert', base, inserts: [] } : { id, mode: 'replace', base, text: base },
    }
  }
  if (isGuardedText) {
    const found = insertionsOf(base, text)
    if ('missing' in found) {
      const line = found.missing.trim() === '' ? '(a blank line)' : `"${found.missing.trim().slice(0, 120)}"`

      return { refused: line }
    }

    return { edit: { id, mode: 'insert', base, inserts: found.inserts } }
  }

  return { edit: { id, mode: 'replace', base, text } }
}

export async function saveDraft($: EngineInterface, text: string): Promise<void> {
  const open = await read($, draft)
  if (open === null) {
    return
  }
  await setDraftText($, open.id, text)
  const other = await otherLayer($)

  if (open.kind === 'custom' || open.kind === 'custom-block') {
    const key = open.kind === 'custom' ? 'custom' : 'contextCustom'
    const target = await writeLayer($, config => {
      const list = config[key]
      const existing = list.find(one => one.id === open.id) ??
        (other?.[key] ?? []).find(one => one.id === open.id) ?? { id: open.id, title: open.title, text: '', isOn: true }
      const next: PromptEditorCustom = { ...existing, text }

      return { ...config, [key]: [...list.filter(one => one.id !== open.id), next] }
    })
    if (open.kind === 'custom-block') {
      $.ui.invalidate('prompt.context')
    }
    await say($, `Saved ${open.title} for ${layerLabel(target)}. ${open.kind === 'custom' ? SECTIONS_TAKE_EFFECT : CONTEXT_TAKES_EFFECT}`)

    return
  }

  if (open.kind === 'block') {
    const base = (await read($, contextBase)).find(block => block.name === open.id)
    if (base === undefined) {
      await say($, 'That block is not in the context any more.')

      return
    }
    const isSame = text === base.text && other?.context[open.id] === undefined
    const target = await writeLayer($, config => ({
      ...config,
      context: isSame ? without(config.context, open.id) : { ...config.context, [open.id]: { mode: 'replace', text } },
    }))
    $.ui.invalidate('prompt.context')
    await say($, `Saved ${open.id} for ${layerLabel(target)}. ${CONTEXT_TAKES_EFFECT}`)

    return
  }

  const isTool = open.kind === 'tool'
  const base = isTool ? (await read($, toolBase))[open.id] : (await engineSection($, open.id))?.text
  if (base === undefined) {
    await say($, isTool ? 'That tool is not listed any more.' : 'Load sections again: this one is not in the prompt any more.')

    return
  }
  const otherEdit = isTool ? other?.tools[open.id] : other?.sections[open.id]
  const result = editFor(open.id, base, text, otherEdit)
  if ('refused' in result) {
    await say(
      $,
      `Not saved: ${open.id} holds safety rules, so it takes added lines only. This line was cut or changed: ${result.refused}`,
    )

    return
  }
  const key = isTool ? 'tools' : 'sections'
  const target = await writeLayer($, config => {
    const map = config[key]
    const wasDropped = map[open.id]?.mode === 'drop'
    let next = result.edit === null ? without(map, open.id) : { ...map, [open.id]: result.edit }
    if (wasDropped && result.edit === null) {
      next = { ...next, [open.id]: { id: open.id, mode: 'drop', base } }
    }

    return { ...config, [key]: next }
  })
  if (isTool) {
    $.ui.invalidate('tool.describe')
  }
  await say($, `Saved ${open.id} for ${layerLabel(target)}. ${isTool ? TOOLS_TAKE_EFFECT : SECTIONS_TAKE_EFFECT}`)
}

/** Takes the layer's edit of the open item away; the other layer's, if any, still applies. */
export async function revertDraft($: EngineInterface): Promise<void> {
  const open = await read($, draft)
  if (open === null) {
    return
  }
  if (open.kind === 'custom' || open.kind === 'custom-block') {
    const list = open.kind === 'custom' ? (await effectiveNow($)).custom : (await effectiveNow($)).contextCustom
    const saved = list.find(one => one.id === open.id)
    await setDraftText($, open.id, saved?.text ?? '')
    await say($, 'Back to the saved text.')

    return
  }
  const target = await writeLayer($, config =>
    open.kind === 'tool'
      ? { ...config, tools: without(config.tools, open.id) }
      : open.kind === 'block'
        ? { ...config, context: without(config.context, open.id) }
        : { ...config, sections: without(config.sections, open.id) },
  )
  const config = await effectiveNow($)
  if (open.kind === 'tool') {
    const base = (await read($, toolBase))[open.id] ?? ''
    await setDraftText($, open.id, applyTool(open.id, base, config))
    $.ui.invalidate('tool.describe')
  } else if (open.kind === 'block') {
    const row = contextRows(await read($, contextBase), config).find(one => one.name === open.id)
    await setDraftText($, open.id, row?.sent ?? row?.base ?? '')
    $.ui.invalidate('prompt.context')
  } else {
    const base = await engineSection($, open.id)
    if (base !== undefined) {
      await setDraftText($, open.id, applyEdit(base.text, config.sections[open.id]) ?? base.text)
    }
  }
  await say($, `Removed the edit of ${open.id} for ${layerLabel(target)}.`)
}

export async function toggleLeaveOut($: EngineInterface): Promise<void> {
  const open = await read($, draft)
  if (open === null) {
    return
  }
  if (open.kind === 'custom' || open.kind === 'custom-block') {
    const key = open.kind === 'custom' ? 'custom' : 'contextCustom'
    const other = await otherLayer($)
    let isOn = true
    const target = await writeLayer($, config => {
      const existing =
        config[key].find(one => one.id === open.id) ?? (other?.[key] ?? []).find(one => one.id === open.id)
      if (existing === undefined) {
        return config
      }
      isOn = !existing.isOn

      return { ...config, [key]: [...config[key].filter(one => one.id !== open.id), { ...existing, isOn }] }
    })
    if (open.kind === 'custom-block') {
      $.ui.invalidate('prompt.context')
    }
    await say($, `${open.title} is ${isOn ? 'on' : 'off'} for ${layerLabel(target)}.`)

    return
  }
  if (open.kind === 'block') {
    const config = await effectiveNow($)
    const isDropped = config.context[open.id]?.mode === 'drop'
    const target = await writeLayer($, layerConfig => ({
      ...layerConfig,
      context: isDropped ? without(layerConfig.context, open.id) : { ...layerConfig.context, [open.id]: { mode: 'drop' } },
    }))
    $.ui.invalidate('prompt.context')
    await say($, `${open.id} is ${isDropped ? 'sent again' : 'left out'} for ${layerLabel(target)}. ${CONTEXT_TAKES_EFFECT}`)

    return
  }
  if (open.kind !== 'section') {
    return
  }
  const base = await engineSection($, open.id)
  if (base === undefined || isGuarded(base.text, open.id)) {
    return
  }
  const isDropped = (await effectiveNow($)).sections[open.id]?.mode === 'drop'
  const target = await writeLayer($, config => ({
    ...config,
    sections: isDropped
      ? without(config.sections, open.id)
      : { ...config.sections, [open.id]: { id: open.id, mode: 'drop', base: base.text } },
  }))
  await say($, `${open.id} is ${isDropped ? 'sent again' : 'left out'} for ${layerLabel(target)}. ${SECTIONS_TAKE_EFFECT}`)
}

export async function deleteCustom($: EngineInterface): Promise<void> {
  const open = await read($, draft)
  if (open === null || (open.kind !== 'custom' && open.kind !== 'custom-block')) {
    return
  }
  const key = open.kind === 'custom' ? 'custom' : 'contextCustom'
  let isHere = false
  const target = await writeLayer($, config => {
    isHere = config[key].some(one => one.id === open.id)

    return { ...config, [key]: config[key].filter(one => one.id !== open.id) }
  })
  if (!isHere) {
    await say($, `${open.title} lives in the other layer: switch to it to delete it there.`)

    return
  }
  if (open.kind === 'custom-block') {
    $.ui.invalidate('prompt.context')
  }
  await update($, draft, () => null)
  await say($, `Deleted ${open.title} for ${layerLabel(target)}.`)
  await go($, open.kind === 'custom' ? 'prompt' : 'context')
}

function uniqueId(prefix: string, slug: string, taken: ReadonlySet<string>): string {
  let id = `${prefix}${slug}`
  for (let n = 2; taken.has(id); n += 1) {
    id = `${prefix}${slug}-${n}`
  }

  return id
}

export async function newCustom($: EngineInterface, kind: 'custom' | 'custom-block', typed: string): Promise<void> {
  const slug = slugName(typed)
  if (slug === '') {
    await say($, 'Type a name first: letters, digits and dashes.')

    return
  }
  const config = await effectiveNow($)
  const isSection = kind === 'custom'
  const taken = new Set([
    ...(isSection ? config.custom : config.contextCustom).map(one => one.id),
    ...(isSection ? ((await read($, prompt))?.sections ?? []).map(one => one.id) : (await read($, contextBase)).map(b => b.name)),
  ])
  const id = uniqueId(isSection ? OWN_PREFIX : '', slug, taken)
  const title = typed.trim()
  const key = isSection ? 'custom' : 'contextCustom'
  await writeLayer($, layerConfig => ({
    ...layerConfig,
    [key]: [...layerConfig[key], { id, title, text: '', isOn: true }],
  }))
  await update($, draft, () => ({ kind, id, title, text: '' }))
  await go($, isSection ? 'section' : 'block')
  await say($, `${title} is added and on. Write its text and Save.`)
}

export async function moveSection($: EngineInterface, id: string, step: -1 | 1): Promise<void> {
  const engine = (await read($, prompt))?.sections ?? []
  const order = moved(composeRows(engine, await effectiveNow($)), id, step)
  if (order === null) {
    return
  }
  await writeLayer($, config => ({ ...config, order }))
}

export async function resetOrder($: EngineInterface): Promise<void> {
  const target = await writeLayer($, config => ({ ...config, order: [] }))
  await say($, `Sections are back in the engine's order for ${layerLabel(target)}.`)
}

// ---------------------------------------------------------------- context blocks

export async function openBlock($: EngineInterface, name: string): Promise<void> {
  const config = await effectiveNow($)
  const own = config.contextCustom.find(one => one.id === name)
  if (own !== undefined) {
    await update($, draft, () => ({ kind: 'custom-block', id: name, title: own.title, text: own.text }))
    await go($, 'block')

    return
  }
  const row = contextRows(await read($, contextBase), config).find(one => one.name === name)
  if (row === undefined) {
    return
  }
  await update($, draft, () => ({ kind: 'block', id: name, title: name, text: row.sent ?? row.base }))
  await go($, 'block')
}

// ---------------------------------------------------------------- tools

export async function loadTools($: EngineInterface): Promise<void> {
  try {
    const listed = await $.tool.list()
    await update($, toolBase, known => {
      const next = { ...known }
      for (const tool of listed) {
        next[tool.name] ??= tool.description
      }

      return next
    })
    await say($, `${listed.length} tools listed.`)
  } catch (error) {
    await say($, `Could not list the tools: ${errorText(error)}`)
  }
}

export async function openTool($: EngineInterface, name: string): Promise<void> {
  const base = (await read($, toolBase))[name]
  if (base === undefined) {
    return
  }
  const text = applyTool(name, base, await effectiveNow($))
  await update($, draft, () => ({ kind: 'tool', id: name, title: name, text }))
  await go($, 'tool')
}

// ---------------------------------------------------------------- attribution

export async function saveAttribution($: EngineInterface, kind: PromptEditorAttributionKind, text: string): Promise<void> {
  const base = (await read($, attributionBase))[kind]
  const target = await writeLayer($, config => {
    const attribution = { ...config.attribution }
    if (text === base) {
      delete attribution[kind]
    } else {
      attribution[kind] = text
    }

    return { ...config, attribution }
  })
  await say($, `Saved the ${kind === 'pr' ? 'pull request' : 'commit'} text for ${layerLabel(target)}. New sessions use it.`)
}

export async function revertAttribution($: EngineInterface, kind: PromptEditorAttributionKind): Promise<void> {
  const target = await writeLayer($, config => {
    const attribution = { ...config.attribution }
    delete attribution[kind]

    return { ...config, attribution }
  })
  await say($, `The ${kind === 'pr' ? 'pull request' : 'commit'} text is the engine's again for ${layerLabel(target)}.`)
}

// ---------------------------------------------------------------- profiles

async function profileFolder($: EngineInterface): Promise<string> {
  return `${(await wherePlaces($)).config}/prompt-editor/profiles`
}

export async function listProfiles($: EngineInterface): Promise<void> {
  const folder = await profileFolder($)
  const entries = await $.fs.list(folder).catch(() => [])
  const list: PromptEditorProfile[] = entries
    .filter(entry => entry.kind === 'file' && entry.name.endsWith('.json'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(entry => ({ name: entry.name.replace(/\.json$/, ''), path: `${folder}/${entry.name}`, size: entry.size }))
  await update($, profiles, () => list)
}

export async function saveProfile($: EngineInterface, typed: string): Promise<void> {
  const name = slugName(typed)
  if (name === '') {
    await say($, 'Type a profile name first: letters, digits and dashes.')

    return
  }
  const path = `${await profileFolder($)}/${name}.json`
  const before = await $.fs.read(path).catch(() => null)
  if (before !== null) {
    await keepCopy($, path, before)
  }
  await $.fs.write(path, configJson(await effectiveNow($)))
  await update($, profileName, () => '')
  await listProfiles($)
  await say($, `${before === null ? 'Saved' : 'Replaced'} profile ${name}: every edit in effect here, both layers merged.`)
}

// Loading replaces a layer, so its old contents are kept as a copy first.
async function snapshotLayer($: EngineInterface, target: PromptEditorLayer): Promise<void> {
  const where = await wherePlaces($)
  const current = target === 'global' ? await read($, globalConfig) : await read($, projectConfig)
  if (current === null) {
    return
  }
  const name = `${target}-${backupName(await $.clock.now()).replace(/\.md$/, '.json')}`
  await $.fs.write(`${where.config}/prompt-editor/history/layers/${name}`, configJson(current))
}

export async function loadProfile($: EngineInterface, profile: Pick<PromptEditorProfile, 'name' | 'path'>): Promise<string> {
  let config: PromptEditorConfig
  try {
    config = readConfig(JSON.parse(await $.fs.read(profile.path)))
  } catch (error) {
    const text = `Could not load profile ${profile.name}: ${errorText(error)}`
    await say($, text)

    return text
  }
  const target = await read($, layer)
  await snapshotLayer($, target)
  await writeLayer($, () => config)
  $.ui.invalidate('prompt.context')
  $.ui.invalidate('tool.describe')
  const text = `Loaded profile ${profile.name} for ${layerLabel(target)}. ${SECTIONS_TAKE_EFFECT}`
  await say($, text)

  return text
}

export async function clearLayer($: EngineInterface): Promise<void> {
  const target = await read($, layer)
  await snapshotLayer($, target)
  await writeLayer($, () => emptyConfig())
  $.ui.invalidate('prompt.context')
  $.ui.invalidate('tool.describe')
  await say($, `Cleared every edit for ${layerLabel(target)}. A copy is in ~/.claude/prompt-editor/history/layers.`)
}

export async function openProfileFile($: EngineInterface, path: string, label: string): Promise<void> {
  await openFile($, { path, label, group: 'instructions', scope: 'user' }, false, configJson(emptyConfig()))
}

export async function openProjectFile($: EngineInterface): Promise<void> {
  const path = await projectPath($)
  const where = await wherePlaces($)
  await openFile($, { path, label: shortPath(where, path), group: 'instructions', scope: 'project' }, false, configJson(emptyConfig()))
}
