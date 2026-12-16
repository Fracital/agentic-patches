import { atom, read, update } from 'claude-code'
import type {
  BoxProps,
  ButtonProps,
  CodeProps,
  ElementConstructor,
  EngineInterface,
  InputProps,
  RenderSurface,
  SelectProps,
  TextProps,
} from 'claude-code'

import type { PromptEditorAttributionKind, PromptEditorView } from '../types'
import {
  clearLayer,
  closeFile,
  createFile,
  deleteCustom,
  effectiveNow,
  isDirty,
  listProfiles,
  loadBackup,
  loadProfile,
  loadTools,
  moveSection,
  newCustom,
  openBlock,
  openFile,
  openProfileFile,
  openProjectFile,
  openSection,
  openTool,
  refreshFiles,
  refreshPrompt,
  resetOrder,
  revertAttribution,
  revertDraft,
  saveAttribution,
  saveDraft,
  saveFile,
  saveProfile,
  setDraftText,
  setFileDraft,
  setLayer,
  showHistory,
  toggleLeaveOut,
} from './actions'
import { GROUPS, NEW_KINDS, asFolderGroup, backupLabel, newFilePath, shortPath, sizeLabel, slugName, tokenLabel } from './catalog'
import {
  ATTRIBUTION_KINDS,
  PROJECT_FILE,
  applyTool,
  composeRows,
  contextRows,
  countEntries,
  fullText,
  emptyConfig,
} from './config'
import { isGuarded } from './sections'
import { go } from './state'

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
const newKind = atom({ plugin: 'prompt-editor', key: 'newKind' } as const, 'output-style:user')
const newName = atom({ plugin: 'prompt-editor', key: 'newName' } as const, '')
const notice = atom({ plugin: 'prompt-editor', key: 'notice' } as const, '')
const open = atom({ plugin: 'prompt-editor', key: 'open' } as const, null, { shape: 'open-2' })
const placesNow = atom({ plugin: 'prompt-editor', key: 'places' } as const, null, { shape: 'places-1' })
const profileName = atom({ plugin: 'prompt-editor', key: 'profileName' } as const, '')
const profiles = atom({ plugin: 'prompt-editor', key: 'profiles' } as const, [], { shape: 'profiles-1' })
const projectConfig = atom({ plugin: 'prompt-editor', key: 'projectConfig' } as const, null, {
  shape: 'config-1',
})
const prompt = atom({ plugin: 'prompt-editor', key: 'prompt' } as const, null, { shape: 'prompt-2' })
const toolBase = atom({ plugin: 'prompt-editor', key: 'toolBase' } as const, {}, { shape: 'tools-1' })
const toolFilter = atom({ plugin: 'prompt-editor', key: 'toolFilter' } as const, '')
const view = atom({ plugin: 'prompt-editor', key: 'view' } as const, 'files')

export type Els = {
  Box: ElementConstructor<BoxProps>
  Text: ElementConstructor<TextProps>
  Button: ElementConstructor<ButtonProps>
  Input: ElementConstructor<InputProps>
  Select: ElementConstructor<SelectProps>
  Code: ElementConstructor<CodeProps>
}

type Ctx = { els: Els; rows: number; surface: RenderSurface }

const TABS: readonly { label: string; view: PromptEditorView; covers: readonly PromptEditorView[] }[] = [
  { label: 'Files', view: 'files', covers: ['files', 'new'] },
  { label: 'Editor', view: 'edit', covers: ['edit', 'history'] },
  { label: 'Prompt', view: 'prompt', covers: ['prompt', 'section', 'full'] },
  { label: 'Context', view: 'context', covers: ['context', 'block'] },
  { label: 'Tools', view: 'tools', covers: ['tools', 'tool'] },
  { label: 'Attribution', view: 'attribution', covers: ['attribution'] },
  { label: 'Profiles', view: 'profiles', covers: ['profiles'] },
]

// The tool list can hold a few hundred tools with MCP servers attached; the
// pane draws the first ones the filter leaves so the tree stays small.
const TOOL_ROWS = 60

async function header($: EngineInterface, ctx: Ctx, current: PromptEditorView) {
  const { Box, Button, Text } = ctx.els
  const message = await read($, notice)

  return (
    <Box flexDirection="column" rowGap={1}>
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        {TABS.map(tab =>
          tab.covers.includes(current) ? (
            <Button key={`tab-${tab.view}`} label={tab.label} variant="primary" onPress={() => go($, tab.view)} />
          ) : (
            <Button key={`tab-${tab.view}`} label={tab.label} onPress={() => go($, tab.view)} />
          ),
        )}
      </Box>
      {message === '' ? null : <Text color="warning">{message}</Text>}
    </Box>
  )
}

async function layerPicker($: EngineInterface, ctx: Ctx) {
  const { Box, Select, Text } = ctx.els
  const target = await read($, layer)
  const global = await read($, globalConfig)
  const project = await read($, projectConfig)

  return (
    <Box flexDirection="column">
      <Select
        key="layer"
        label="Save edits for"
        value={target}
        options={[
          { value: 'global', label: `Everywhere (${countEntries(global)} edits)` },
          {
            value: 'project',
            label: `This project, ${PROJECT_FILE} (${project === null ? 'no file' : `${countEntries(project)} edits`})`,
          },
        ]}
        onSelect={value => setLayer($, value)}
      />
      <Text dimColor>The project file wins over Everywhere, key by key.</Text>
    </Box>
  )
}

async function filesView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Text } = ctx.els
  const list = await read($, files)

  return (
    <Box flexDirection="column" rowGap={1}>
      <Box flexDirection="row" columnGap={1}>
        <Button key="rescan" label="Rescan" onPress={() => refreshFiles($)} />
        <Button key="to-new" label="New file" onPress={() => go($, 'new')} />
      </Box>
      {GROUPS.map(group => {
        const inGroup = list.filter(one => one.group === group.group)
        if (group.group === 'memory' && inGroup.length === 0) {
          return null
        }

        return (
          <Box key={`group-${group.group}`} flexDirection="column">
            <Text bold>{group.title}</Text>
            <Text dimColor>{group.hint}</Text>
            {inGroup.length === 0 ? (
              <Text dimColor>None yet. New file makes one.</Text>
            ) : (
              inGroup.map(one => (
                <Button key={`file:${one.path}`} plain onPress={() => openFile($, one, false)}>
                  {one.label}{' '}
                  <Text dimColor>
                    {one.scope}
                    {one.isOnDisk ? `, ${sizeLabel(one.size)}` : ', not created'}
                    {one.isLoaded ? ', loaded' : ''}
                  </Text>
                </Button>
              ))
            )}
          </Box>
        )
      })}
    </Box>
  )
}

async function newView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Input, Select, Text } = ctx.els
  const where = await read($, placesNow)
  const kindValue = await read($, newKind)
  const name = await read($, newName)
  const kind = NEW_KINDS.find(one => one.value === kindValue) ?? NEW_KINDS[0]
  const slug = slugName(name)
  const group = kind === undefined ? null : asFolderGroup(kind.group)
  const target =
    where === null || kind === undefined || group === null || slug === ''
      ? null
      : shortPath(where, newFilePath(where, group, kind.scope, slug))

  return (
    <Box flexDirection="column" rowGap={1}>
      <Text bold>New file</Text>
      <Select
        key="new-kind"
        label="Kind"
        value={kindValue}
        options={NEW_KINDS.map(one => ({ value: one.value, label: one.label }))}
        onSelect={value => update($, newKind, () => value)}
      />
      <Input
        key="new-name"
        label="Name"
        placeholder="terse-reviewer"
        value={name}
        submitLabel="create"
        onInput={value => update($, newName, () => value)}
        onSubmit={value => createFile($, value)}
      />
      <Text dimColor wrap="truncate-start">
        {target === null ? 'Type a name to see the path.' : `Creates ${target}`}
      </Text>
      <Box flexDirection="row" columnGap={1}>
        <Button key="create" label="Create" variant="primary" onPress={() => createFile($, name)} />
        <Button key="new-back" label="Back" onPress={() => go($, 'files')} />
      </Box>
    </Box>
  )
}

async function editView($: EngineInterface, ctx: Ctx) {
  const { rows } = ctx
  const { Box, Button, Input, Text } = ctx.els
  const file = await read($, open)
  if (file === null) {
    return <Text dimColor>No file open. Pick one under Files.</Text>
  }
  const lines = file.draft === '' ? 0 : file.draft.split('\n').length
  const summary = `${file.scope} ${file.group}, ${lines} lines, ${file.draft.length} chars, ${tokenLabel(file.draft.length)}`

  return (
    <Box flexDirection="column" rowGap={1}>
      <Box flexDirection="column">
        <Text bold wrap="truncate-start">
          {file.label}
        </Text>
        <Text dimColor>
          {summary}
          {isDirty(file) ? ', unsaved' : ''}
        </Text>
      </Box>
      {file.diskMtimeMs === null ? null : (
        <Box flexDirection="row" columnGap={1}>
          <Button key="overwrite" label="Overwrite" onPress={() => saveFile($, true)} />
          <Button key="reload" label="Load the disk version" onPress={() => openFile($, file, true)} />
        </Box>
      )}
      <Input
        key="draft"
        rows={Math.max(6, rows - 10)}
        value={file.draft}
        submitLabel="save"
        onInput={value => setFileDraft($, file.path, value)}
        onSubmit={async value => {
          await setFileDraft($, file.path, value)
          await saveFile($, false)
        }}
      />
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key="save" label="Save" variant="primary" onPress={() => saveFile($, false)} />
        <Button key="revert" label="Revert" onPress={() => setFileDraft($, file.path, file.saved)} />
        <Button key="history" label="History" onPress={() => showHistory($)} />
        <Button key="close" label="Close" onPress={() => closeFile($)} />
      </Box>
    </Box>
  )
}

async function historyView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Text } = ctx.els
  const file = await read($, open)
  if (file === null) {
    return <Text dimColor>No file open. Pick one under Files.</Text>
  }
  const list = await read($, backups)

  return (
    <Box flexDirection="column" rowGap={1}>
      <Text bold wrap="truncate-start">
        Saved copies of {file.label}
      </Text>
      <Text dimColor>
        Each save keeps the version it replaced. Pick one to load it into the editor, then Save to restore it.
      </Text>
      {list.length === 0 ? (
        <Text dimColor>No copies yet: the first save makes one.</Text>
      ) : (
        <Box flexDirection="column">
          {list.map(one => (
            <Button key={`backup:${one.name}`} plain onPress={() => loadBackup($, one)}>
              {backupLabel(one.name)} <Text dimColor>{sizeLabel(one.size)}</Text>
            </Button>
          ))}
        </Box>
      )}
      <Button key="history-back" label="Back to the editor" onPress={() => go($, 'edit')} />
    </Box>
  )
}

async function promptView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Input, Text } = ctx.els
  const composed = await read($, prompt)
  const config = await effectiveNow($)
  const rows = composed === null ? [] : composeRows(composed.sections, config)
  const total = fullText(rows).length

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button
          key="compose"
          label={composed === null ? 'Load sections' : 'Refresh'}
          variant="primary"
          onPress={() => refreshPrompt($)}
        />
        {composed === null ? null : <Button key="to-full" label="Full text" onPress={() => go($, 'full')} />}
        {composed === null || config.order.length === 0 ? null : (
          <Button key="reset-order" label="Engine order" onPress={() => resetOrder($)} />
        )}
      </Box>
      {composed === null ? (
        <Text dimColor>
          Load sections composes the system prompt this session sends, section by section. Pick one to edit it, move it
          with the arrows, or add sections of your own.
        </Text>
      ) : (
        <Box flexDirection="column">
          <Text dimColor>
            {rows.filter(row => row.sent !== null).length} of {rows.length} sections sent, {total} chars,{' '}
            {tokenLabel(total)}. Output style: {composed.outputStyle}.
          </Text>
          {rows.map(row => (
            <Box key={`row-${row.id}`} flexDirection="row" columnGap={1}>
              <Button key={`up:${row.id}`} plain label="↑" onPress={() => moveSection($, row.id, -1)} />
              <Button key={`down:${row.id}`} plain label="↓" onPress={() => moveSection($, row.id, 1)} />
              <Button key={`section:${row.id}`} plain onPress={() => openSection($, row.id)}>
                {row.sent === null ? '- ' : row.edit !== undefined || row.isCustom ? '* ' : '  '}
                {row.title}{' '}
                <Text dimColor>
                  {row.scope}, {(row.sent ?? row.base).length} chars
                  {row.isCustom ? ', yours' : ''}
                  {row.sent === null ? (row.isCustom ? ', off' : ', left out') : row.edit !== undefined ? ', edited' : ''}
                  {row.isAddOnly ? ', add-only' : ''}
                </Text>
              </Button>
            </Box>
          ))}
        </Box>
      )}
      <Input
        key="new-section"
        label="New section"
        placeholder="house rules"
        submitLabel="add"
        onSubmit={value => newCustom($, 'custom', value)}
      />
      <Text dimColor>
        * edited or yours, - not sent. Shared sections stay ahead of session ones (the prompt cache boundary sits
        between them). Add-only sections hold safety rules: lines can be added to them, never cut or changed.
      </Text>
    </Box>
  )
}

async function sectionView($: EngineInterface, ctx: Ctx) {
  const { rows } = ctx
  const { Box, Button, Input, Text } = ctx.els
  const open = await read($, draft)
  const composed = await read($, prompt)
  const config = await effectiveNow($)
  if (open === null || (open.kind !== 'section' && open.kind !== 'custom')) {
    return <Text dimColor>No section open. Load sections and pick one.</Text>
  }
  const isCustom = open.kind === 'custom'
  const own = config.custom.find(one => one.id === open.id)
  const base = composed?.sections.find(one => one.id === open.id)
  if (!isCustom && base === undefined) {
    return <Text dimColor>That section is not in the prompt any more. Load sections again.</Text>
  }
  const edit = config.sections[open.id]
  const isAddOnly = base !== undefined && isGuarded(base.text, open.id)
  const isStale = edit !== undefined && base !== undefined && edit.base !== base.text

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Box flexDirection="column">
        <Text bold>{open.title}</Text>
        <Text dimColor>
          {isCustom
            ? `Your section ${open.id}, ${own?.isOn === false ? 'off' : 'on'}, ${open.text.length} chars`
            : `${base?.scope ?? ''}, engine text ${base?.text.length ?? 0} chars, yours ${open.text.length} chars${edit?.mode === 'drop' ? ', left out' : edit !== undefined ? ', edited' : ''}`}
        </Text>
        <Text dimColor>
          {isCustom
            ? 'Sent in the session part of the prompt where the arrows put it.'
            : isAddOnly
              ? 'Add-only: this section holds safety rules. Add lines anywhere in it; its own lines stay as the engine wrote them.'
              : 'Full edit: what you save here is sent in place of the engine text.'}
        </Text>
        {isStale ? (
          <Text color="warning">
            The engine's text for this section changed since you edited it.
            {isAddOnly ? ' Your added lines stay under the same lines as before.' : ' Your text is still sent.'}
          </Text>
        ) : null}
      </Box>
      <Input
        key="section-draft"
        rows={Math.max(6, rows - 14)}
        value={open.text}
        submitLabel="save"
        onInput={value => setDraftText($, open.id, value)}
        onSubmit={value => saveDraft($, value)}
      />
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key="section-save" label="Save" variant="primary" onPress={() => saveDraft($, open.text)} />
        {isCustom ? (
          <Button key="section-toggle" label={own?.isOn === false ? 'Turn on' : 'Turn off'} onPress={() => toggleLeaveOut($)} />
        ) : (
          <Button key="section-revert" label="Use the engine text" onPress={() => revertDraft($)} />
        )}
        {isCustom || isAddOnly ? null : (
          <Button
            key="section-drop"
            label={edit?.mode === 'drop' ? 'Send it again' : 'Leave it out'}
            onPress={() => toggleLeaveOut($)}
          />
        )}
        {isCustom ? <Button key="section-delete" label="Delete" onPress={() => deleteCustom($)} /> : null}
        <Button key="section-back" label="Back" onPress={() => go($, 'prompt')} />
      </Box>
    </Box>
  )
}

async function fullView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Code, Text } = ctx.els
  const composed = await read($, prompt)
  if (composed === null) {
    return <Text dimColor>Load sections first.</Text>
  }
  const text = fullText(composeRows(composed.sections, await effectiveNow($)))

  return (
    <Box flexDirection="column" rowGap={1}>
      <Text dimColor>
        The system prompt sections as this session composes them with your edits: {text.length} chars,{' '}
        {tokenLabel(text.length)}. The host and the provider may add text of their own around it.
      </Text>
      <Box flexDirection="row" columnGap={1}>
        <Button
          key="copy-full"
          label="Copy"
          onPress={async press => {
            const copied = await $.ui.copy({ text, surface: press.surface })
            await update($, notice, () => (copied.isCopied ? 'Copied.' : 'Could not copy here.'))
          }}
        />
        <Button key="full-back" label="Back" onPress={() => go($, 'prompt')} />
      </Box>
      <Code source={text} language="markdown" wrap="wrap" />
    </Box>
  )
}

async function contextView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Input, Text } = ctx.els
  const base = await read($, contextBase)
  const rows = contextRows(base, await effectiveNow($))

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Text dimColor>
        Context blocks ride with the first user message of a conversation: CLAUDE.md files (claudeMd), your email, the
        date, git status, and blocks of your own.
      </Text>
      {base.length === 0 ? (
        <Text dimColor>The engine's blocks show here once a conversation starts with this mod loaded (or after /clear).</Text>
      ) : null}
      <Box flexDirection="column">
        {rows.map(row => (
          <Button key={`block:${row.name}`} plain onPress={() => openBlock($, row.name)}>
            {row.sent === null ? '- ' : row.edit !== undefined || row.isCustom ? '* ' : '  '}
            {row.name}{' '}
            <Text dimColor>
              {(row.sent ?? row.base).length} chars
              {row.isCustom ? ', yours' : ''}
              {row.isEngineOwned ? ', engine sends its own' : ''}
              {row.sent === null ? (row.isCustom ? ', off' : ', left out') : row.edit !== undefined ? ', edited' : ''}
            </Text>
          </Button>
        ))}
      </Box>
      <Input
        key="new-block"
        label="New block"
        placeholder="teamNotes"
        submitLabel="add"
        onSubmit={value => newCustom($, 'custom-block', value)}
      />
    </Box>
  )
}

async function blockView($: EngineInterface, ctx: Ctx) {
  const { rows } = ctx
  const { Box, Button, Code, Input, Text } = ctx.els
  const open = await read($, draft)
  if (open === null || (open.kind !== 'block' && open.kind !== 'custom-block')) {
    return <Text dimColor>No block open. Pick one under Context.</Text>
  }
  const config = await effectiveNow($)
  const row = contextRows(await read($, contextBase), config).find(one => one.name === open.id)
  const isCustom = open.kind === 'custom-block'
  if (row?.isEngineOwned === true) {
    return (
      <Box flexDirection="column" rowGap={1}>
        <Text bold>{open.id}</Text>
        <Text dimColor>The engine sends its own {open.id} whatever a hook answers, so it is shown read only.</Text>
        <Code source={row.base} wrap="wrap" />
        <Button key="block-back" label="Back" onPress={() => go($, 'context')} />
      </Box>
    )
  }

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Text bold>{open.title}</Text>
      <Text dimColor>
        {isCustom ? `Your block, sent as "${open.id}"` : `Engine block, ${row?.base.length ?? 0} chars as composed`}
        {row?.sent === null ? (isCustom ? ', off' : ', left out') : ''}
      </Text>
      <Input
        key="block-draft"
        rows={Math.max(6, rows - 12)}
        value={open.text}
        submitLabel="save"
        onInput={value => setDraftText($, open.id, value)}
        onSubmit={value => saveDraft($, value)}
      />
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key="block-save" label="Save" variant="primary" onPress={() => saveDraft($, open.text)} />
        {isCustom ? null : <Button key="block-revert" label="Use the engine text" onPress={() => revertDraft($)} />}
        <Button
          key="block-drop"
          label={isCustom ? (row?.sent === null ? 'Turn on' : 'Turn off') : row?.sent === null ? 'Send it again' : 'Leave it out'}
          onPress={() => toggleLeaveOut($)}
        />
        {isCustom ? <Button key="block-delete" label="Delete" onPress={() => deleteCustom($)} /> : null}
        <Button key="block-back" label="Back" onPress={() => go($, 'context')} />
      </Box>
    </Box>
  )
}

async function toolsView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Input, Text } = ctx.els
  const base = await read($, toolBase)
  const filter = (await read($, toolFilter)).trim().toLowerCase()
  const config = await effectiveNow($)
  const names = Object.keys(base).sort((a, b) => a.localeCompare(b))
  const matching = names.filter(name => filter === '' || name.toLowerCase().includes(filter))

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Text dimColor>
        Tool descriptions are what the model reads about each tool. Descriptions that hold safety rules (Bash's git
        and destructive-command rules, for one) are add-only.
      </Text>
      <Box flexDirection="row" columnGap={1}>
        <Button key="load-tools" label="Load tools" variant="primary" onPress={() => loadTools($)} />
      </Box>
      <Input
        key="tool-filter"
        label="Filter"
        placeholder="Bash"
        value={await read($, toolFilter)}
        submitLabel="filter"
        onInput={value => update($, toolFilter, () => value)}
        onSubmit={value => update($, toolFilter, () => value)}
      />
      <Text dimColor>
        {matching.length} of {names.length} tools
        {matching.length > TOOL_ROWS ? `, the first ${TOOL_ROWS} shown: filter to see the rest` : ''}.
      </Text>
      <Box flexDirection="column">
        {matching.slice(0, TOOL_ROWS).map(name => {
          const description = base[name] ?? ''
          const edit = config.tools[name]

          return (
            <Button key={`tool:${name}`} plain onPress={() => openTool($, name)}>
              {edit === undefined ? '  ' : '* '}
              {name}{' '}
              <Text dimColor>
                {applyTool(name, description, config).length} chars
                {edit === undefined ? '' : ', edited'}
                {isGuarded(description, name) ? ', add-only' : ''}
              </Text>
            </Button>
          )
        })}
      </Box>
    </Box>
  )
}

async function toolView($: EngineInterface, ctx: Ctx) {
  const { rows } = ctx
  const { Box, Button, Input, Text } = ctx.els
  const open = await read($, draft)
  if (open === null || open.kind !== 'tool') {
    return <Text dimColor>No tool open. Pick one under Tools.</Text>
  }
  const base = (await read($, toolBase))[open.id] ?? ''
  const isAddOnly = isGuarded(base, open.id)
  const edit = (await effectiveNow($)).tools[open.id]

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Text bold>{open.id}</Text>
      <Text dimColor>
        Engine description {base.length} chars, yours {open.text.length}
        {edit === undefined ? '' : ', edited'}.{' '}
        {isAddOnly
          ? 'Add-only: it holds safety rules, so lines can be added and its own stay as written.'
          : 'Full edit: what you save is sent in place of the engine description.'}
      </Text>
      <Input
        key="tool-draft"
        rows={Math.max(6, rows - 12)}
        value={open.text}
        submitLabel="save"
        onInput={value => setDraftText($, open.id, value)}
        onSubmit={value => saveDraft($, value)}
      />
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key="tool-save" label="Save" variant="primary" onPress={() => saveDraft($, open.text)} />
        <Button key="tool-revert" label="Use the engine text" onPress={() => revertDraft($)} />
        <Button key="tool-back" label="Back" onPress={() => go($, 'tools')} />
      </Box>
    </Box>
  )
}

async function attributionView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Input, Text } = ctx.els
  const base = await read($, attributionBase)
  const config = await effectiveNow($)
  const names: Record<PromptEditorAttributionKind, string> = { commit: 'Commit messages', pr: 'Pull request bodies' }

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Text dimColor>
        The attribution lines Claude is asked to end commit messages and pull request bodies with. Empty asks for none.
      </Text>
      {ATTRIBUTION_KINDS.map(kind => {
        const engine = base[kind]
        const mine = config.attribution[kind]

        return (
          <Box key={`attribution-${kind}`} flexDirection="column">
            <Text bold>{names[kind]}</Text>
            <Text dimColor>
              {engine === undefined
                ? 'The engine text shows once a session composes it.'
                : `Engine: ${engine === '' ? '(none)' : engine.replace(/\n/g, ' / ')}`}
            </Text>
            <Input
              key={`attribution:${kind}`}
              rows={3}
              value={mine ?? engine ?? ''}
              submitLabel="save"
              onSubmit={value => saveAttribution($, kind, value)}
            />
            {mine === undefined ? null : (
              <Button key={`attribution-revert:${kind}`} label="Use the engine text" onPress={() => revertAttribution($, kind)} />
            )}
          </Box>
        )
      })}
    </Box>
  )
}

async function profilesView($: EngineInterface, ctx: Ctx) {
  const { Box, Button, Input, Text } = ctx.els
  const list = await read($, profiles)
  const name = await read($, profileName)
  const project = await read($, projectConfig)

  return (
    <Box flexDirection="column" rowGap={1}>
      {await layerPicker($, ctx)}
      <Text dimColor>
        A profile is a JSON file in ~/.claude/prompt-editor/profiles holding every edit: sections, order, your
        sections, context blocks, tool descriptions and attribution. Loading one replaces the layer picked above; the
        layer's old edits are copied to ~/.claude/prompt-editor/history/layers first.
      </Text>
      <Input
        key="profile-name"
        label="Save what is in effect as"
        placeholder="terse"
        value={name}
        submitLabel="save"
        onInput={value => update($, profileName, () => value)}
        onSubmit={value => saveProfile($, value)}
      />
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key="profiles-refresh" label="Refresh" onPress={() => listProfiles($)} />
        <Button key="project-file" label={project === null ? 'Create the project file' : 'Edit the project file'} onPress={() => openProjectFile($)} />
        <Button key="clear-layer" label="Clear this layer" onPress={() => clearLayer($)} />
      </Box>
      {list.length === 0 ? (
        <Text dimColor>No profiles yet.</Text>
      ) : (
        <Box flexDirection="column">
          {list.map(one => (
            <Box key={`profile-${one.name}`} flexDirection="row" columnGap={1}>
              <Button key={`profile-load:${one.name}`} label={`Load ${one.name}`} onPress={() => loadProfile($, one)} />
              <Button key={`profile-open:${one.name}`} plain onPress={() => openProfileFile($, one.path, `profile ${one.name}`)}>
                edit <Text dimColor>{sizeLabel(one.size)}</Text>
              </Button>
            </Box>
          ))}
        </Box>
      )}
      <Text dimColor>/prompt-editor --profile NAME loads one from any session, the terminal included.</Text>
    </Box>
  )
}

// A switch, not a table: the engine refuses $ handed to a function it cannot name.
async function body($: EngineInterface, ctx: Ctx, current: PromptEditorView) {
  switch (current) {
    case 'files':
      return filesView($, ctx)
    case 'new':
      return newView($, ctx)
    case 'edit':
      return editView($, ctx)
    case 'history':
      return historyView($, ctx)
    case 'prompt':
      return promptView($, ctx)
    case 'section':
      return sectionView($, ctx)
    case 'full':
      return fullView($, ctx)
    case 'context':
      return contextView($, ctx)
    case 'block':
      return blockView($, ctx)
    case 'tools':
      return toolsView($, ctx)
    case 'tool':
      return toolView($, ctx)
    case 'attribution':
      return attributionView($, ctx)
    case 'profiles':
      return profilesView($, ctx)
  }
}

export async function pane($: EngineInterface, ctx: Ctx) {
  const { Box } = ctx.els
  const current = await read($, view)

  return (
    <Box flexDirection="column" rowGap={1}>
      {await header($, ctx, current)}
      {await body($, ctx, current)}
    </Box>
  )
}

export async function glance($: EngineInterface, ctx: Ctx) {
  const { Box, Text } = ctx.els
  const file = await read($, open)
  const config = await effectiveNow($)

  return (
    <Box flexDirection="column">
      <Text bold>System prompt</Text>
      <Text dimColor wrap="truncate-start">
        {file === null ? `${countEntries(config)} edits in effect` : `${file.label}${isDirty(file) ? ', unsaved' : ''}`}
      </Text>
    </Box>
  )
}

