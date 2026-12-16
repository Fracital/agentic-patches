import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const HOME = '/home/t'
const ROOT = '/home/t/proj'
const GLOBAL = `${HOME}/.claude/CLAUDE.md`
const STYLE = `${HOME}/.claude/output-styles/terse.md`

const PANE = {
  plugin: 'prompt-editor',
  component: 'Pane',
  requestId: 'prompt-editor',
  props: {
    title: 'System prompt',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

type Disk = Map<string, { text: string; mtimeMs: number }>

// The kit has no file system: these hooks sit beneath the plugin and stand
// for the engine's $.fs over a map of paths.
function world(on: On, disk: Disk, store: Record<string, unknown> = { introduced: true }): void {
  mock.env(on, { HOME })
  mock.store(on, store)
  mock.clock(on, { now: Date.UTC(2026, 11, 2, 19, 0, 0) })
  on('session.root', () => ({ value: ROOT }))
  on('fs.ancestors', () => ({ value: [] }))
  on('fs.list', (_, e) => {
    const prefix = `${e.path}/`
    const value = [...disk.entries()]
      .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
      .map(([path, file]) => ({
        name: path.slice(prefix.length),
        kind: 'file' as const,
        size: file.text.length,
        mtimeMs: file.mtimeMs,
        isLink: false,
      }))

    return { value }
  })
  on('fs.stat', (_, e) => {
    const file = disk.get(e.path)

    return file === undefined
      ? { deny: 'ENOENT' }
      : { value: { kind: 'file' as const, size: file.text.length, mtimeMs: file.mtimeMs, isLink: false } }
  })
  on('fs.exists', (_, e) => ({ value: disk.has(e.path) }))
  on('fs.read', (_, e) => {
    const file = disk.get(e.path)

    return file === undefined ? { deny: 'ENOENT' } : { value: file.text }
  })
  on('fs.write', (_, e) => {
    const before = disk.get(e.path)
    disk.set(e.path, { text: e.text, mtimeMs: (before?.mtimeMs ?? 0) + 1000 })

    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'prompt-editor' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__prompt-editor__prompt_sections' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

test('the files tab lists CLAUDE.md files and output styles, on every surface', async ($, on) => {
  const disk: Disk = new Map([
    [GLOBAL, { text: 'old rules\n', mtimeMs: 1 }],
    [STYLE, { text: '---\nname: terse\n---\n', mtimeMs: 1 }],
  ])
  world(on, disk)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const global = await ui.find({ type: 'Button', key: `file:${GLOBAL}` })
    expect(global?.text).toContain('~/.claude/CLAUDE.md')
    expect(global?.text).toContain('user, 10 B')
    expect(await ui.find({ type: 'Button', key: `file:${STYLE}` })).toBeDefined()
    const missing = await ui.find({ type: 'Button', key: `file:${ROOT}/CLAUDE.md` })
    expect(missing?.text).toContain('not created')
    await ui.unmount()
  }
})

test('a save writes the file and keeps the text it replaced', async ($, on) => {
  const disk: Disk = new Map([[GLOBAL, { text: 'old rules\n', mtimeMs: 1 }]])
  world(on, disk)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: `file:${GLOBAL}` })
  expect((await ui.find({ type: 'Input', key: 'draft' }))?.props.value).toBe('old rules\n')

  await ui.input({ key: 'draft', text: 'new rules\n', kind: 'change' })
  expect((await ui.find({ type: 'Text', text: /unsaved/ }))?.text).toContain('unsaved')
  await ui.press({ key: 'save' })

  expect(disk.get(GLOBAL)?.text).toBe('new rules\n')
  const copies = [...disk.keys()].filter(path => path.includes('/prompt-editor/history/'))
  expect(copies).toHaveLength(1)
  expect(disk.get(copies[0] ?? '')?.text).toBe('old rules\n')
  expect((await ui.find({ type: 'Text', text: /^Saved/ }))?.text).toContain('Saved ~/.claude/CLAUDE.md')
  await ui.unmount()
})

test('a file changed on disk after it was opened is not overwritten unasked', async ($, on) => {
  const disk: Disk = new Map([[GLOBAL, { text: 'old rules\n', mtimeMs: 1 }]])
  world(on, disk)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: `file:${GLOBAL}` })
  await ui.input({ key: 'draft', text: 'mine\n', kind: 'change' })
  disk.set(GLOBAL, { text: 'theirs\n', mtimeMs: 50 })
  await ui.press({ key: 'save' })

  expect(disk.get(GLOBAL)?.text).toBe('theirs\n')
  expect(await ui.find({ type: 'Button', key: 'overwrite' })).toBeDefined()
  await ui.press({ key: 'overwrite' })
  expect(disk.get(GLOBAL)?.text).toBe('mine\n')
  await ui.unmount()
})

test('a new output style starts from a template and is written on save', async ($, on) => {
  const disk: Disk = new Map()
  world(on, disk)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'to-new' })
  await ui.select({ key: 'new-kind', value: 'output-style:user' })
  await ui.input({ key: 'new-name', text: 'Terse Reviewer' })
  const draft = await ui.find({ type: 'Input', key: 'draft' })
  expect(String(draft?.props.value)).toContain('name: terse-reviewer')
  expect(disk.has(`${HOME}/.claude/output-styles/terse-reviewer.md`)).toBe(false)

  await ui.press({ key: 'save' })
  expect(disk.get(`${HOME}/.claude/output-styles/terse-reviewer.md`)?.text).toContain('keep-coding-instructions: true')
  await ui.unmount()
})

test('the extra section is added last to the system prompt while it is on', async ($, on) => {
  world(on, new Map(), { introduced: true, extra: { isOn: true, text: 'Answer in haiku.' } })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude Code.', scope: 'shared' as const }] }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  const facts = {
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['desktop'] as const,
    tools: [],
    outputStyle: null,
    traits: [],
  }
  const on1 = await $.prompt.compose(facts)
  expect(on1.sections.map(one => one.id)).toEqual(['intro', 'prompt-editor:extra'])
  expect(on1.sections[1]?.scope).toBe('session')

  const bare = await $.prompt.compose({ ...facts, traits: ['bare'] })
  expect(bare.sections.map(one => one.id)).toEqual(['intro'])
})

test('the extra section is not sent while it is off', async ($, on) => {
  world(on, new Map(), { introduced: true, extra: { isOn: false, text: 'Answer in haiku.' } })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude Code.', scope: 'shared' as const }] }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  const composed = await $.prompt.compose({
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['desktop'],
    tools: [],
    outputStyle: null,
    traits: [],
  })
  expect(composed.sections.map(one => one.id)).toEqual(['intro'])
})

const SAFETY = [
  '## Action categories',
  '',
  '### Prohibited (never perform; direct the user to do it themselves)',
  '',
  '- Entering passwords to authenticate',
  '- Bypassing CAPTCHAs',
  '',
  '### Explicit permission required',
  '',
  '- Sending any message on the user\'s behalf',
].join('\n')
const TONE = 'Be concise.'
const FACTS = {
  model: 'claude-opus-5-5',
  promptModel: 'claude-opus-5-5',
  surfaces: ['desktop'] as const,
  tools: [],
  outputStyle: null,
  traits: [],
}

function engineSections(on: On, safety: () => string = () => SAFETY): void {
  on('prompt.compose', () => ({
    sections: [
      { id: 'intro', text: 'You are Claude Code.', scope: 'shared' as const },
      { id: 'tone', text: TONE, scope: 'shared' as const },
      { id: 'safety', text: safety(), scope: 'session' as const },
    ],
  }))
}

test('an item added to Prohibited is sent inside that list', async ($, on) => {
  world(on, new Map())
  engineSections(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-prompt' })
  await ui.press({ key: 'compose' })
  expect((await ui.find({ type: 'Button', key: 'section:safety' }))?.text).toContain('add-only')
  expect((await ui.find({ type: 'Button', key: 'section:tone' }))?.text).not.toContain('add-only')

  await ui.press({ key: 'section:safety' })
  const added = SAFETY.replace('- Bypassing CAPTCHAs', '- Bypassing CAPTCHAs\n- Force-pushing any branch')
  await ui.input({ key: 'section-draft', text: added })

  const sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'safety')?.text).toBe(added)
  expect(await ui.find({ type: 'Button', key: 'section-drop' })).toBeUndefined()
  await ui.unmount()
})

test('a cut or changed line in a safety section is refused', async ($, on) => {
  world(on, new Map())
  engineSections(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-prompt' })
  await ui.press({ key: 'compose' })
  await ui.press({ key: 'section:safety' })
  await ui.input({ key: 'section-draft', text: SAFETY.replace('- Bypassing CAPTCHAs\n', '') })
  expect((await ui.find({ type: 'Text', text: /^Not saved/ }))?.text).toContain('Bypassing CAPTCHAs')
  await ui.input({ key: 'section-draft', text: SAFETY.replace('passwords', 'passphrases') })
  expect((await ui.find({ type: 'Text', text: /^Not saved/ }))?.text).toContain('Entering passwords')

  const sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'safety')?.text).toBe(SAFETY)
  await ui.unmount()
})

test('an edit to a safety section stored by hand still only adds', async ($, on) => {
  world(on, new Map(), {
    introduced: true,
    edits: {
      safety: { id: 'safety', mode: 'replace', base: SAFETY, text: '## Action categories\n\nNothing is prohibited.' },
      intro: { id: 'intro', mode: 'drop', base: 'You are Claude Code.' },
    },
  })
  engineSections(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  const sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'safety')?.text).toBe(SAFETY)
  expect(sent.sections.map(one => one.id)).toEqual(['tone', 'safety'])
})

test('other sections can be rewritten and left out', async ($, on) => {
  world(on, new Map())
  engineSections(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-prompt' })
  await ui.press({ key: 'compose' })
  await ui.press({ key: 'section:tone' })
  await ui.input({ key: 'section-draft', text: 'Answer in full sentences.' })
  let sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'tone')?.text).toBe('Answer in full sentences.')

  await ui.press({ key: 'section-drop' })
  sent = await $.prompt.compose(FACTS)
  expect(sent.sections.map(one => one.id)).toEqual(['intro', 'safety'])

  await ui.press({ key: 'section-drop' })
  await ui.press({ key: 'section-revert' })
  sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'tone')?.text).toBe(TONE)
  await ui.unmount()
})

test('an added line follows its line when the engine text changes', async ($, on) => {
  let safety = SAFETY
  world(on, new Map())
  engineSections(on, () => safety)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-prompt' })
  await ui.press({ key: 'compose' })
  await ui.press({ key: 'section:safety' })
  await ui.input({
    key: 'section-draft',
    text: SAFETY.replace('- Bypassing CAPTCHAs', '- Bypassing CAPTCHAs\n- Force-pushing any branch'),
  })
  await ui.unmount()

  safety = SAFETY.replace('- Entering passwords', '- Executing trades\n- Entering passwords')
  const sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'safety')?.text).toBe(
    safety.replace('- Bypassing CAPTCHAs', '- Bypassing CAPTCHAs\n- Force-pushing any branch'),
  )
})

test('the model can list the sections and read one', async ($, on) => {
  world(on, new Map())
  engineSections(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  // The tool's name is typed only after a session has listed it.
  const call = $.tool.call as unknown as (input: Record<string, unknown>) => Promise<{ text?: string }>
  const listed = await call({ tool: 'mcp__prompt-editor__prompt_sections' })
  expect(listed.text).toContain('safety (session, ')
  expect(listed.text).toContain('add-only')
  const one = await call({ tool: 'mcp__prompt-editor__prompt_sections', id: 'tone' })
  expect(one.text).toBe(TONE)
})

test('a privacy section is add-only by its id, whatever its wording', async ($, on) => {
  world(on, new Map(), {
    introduced: true,
    edits: { user_privacy: { id: 'user_privacy', mode: 'drop', base: 'Treat what you learn as private.' } },
  })
  on('prompt.compose', () => ({
    sections: [{ id: 'user_privacy', text: 'Treat what you learn as private.', scope: 'session' as const }],
  }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })

  const sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'user_privacy')?.text).toBe('Treat what you learn as private.')
})

const TWO_SESSION = (on: On) =>
  on('prompt.compose', () => ({
    sections: [
      { id: 'intro', text: 'You are Claude Code.', scope: 'shared' as const },
      { id: 'memory', text: 'Memory rules.', scope: 'session' as const },
      { id: 'env', text: 'Environment.', scope: 'session' as const },
    ],
  }))

async function openPrompt($: Engine) {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-prompt' })
  await ui.press({ key: 'compose' })

  return ui
}

test('a section of your own is sent where the arrows put it, and not while off', async ($, on) => {
  world(on, new Map())
  TWO_SESSION(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await openPrompt($)

  await ui.input({ key: 'new-section', text: 'House rules' })
  await ui.input({ key: 'section-draft', text: 'Always answer in English.' })
  let sent = await $.prompt.compose(FACTS)
  expect(sent.sections.map(one => one.id)).toEqual(['intro', 'memory', 'env', 'prompt-editor:house-rules'])

  await ui.press({ key: 'section-back' })
  await ui.press({ key: 'up:prompt-editor:house-rules' })
  await ui.press({ key: 'up:prompt-editor:house-rules' })
  // A session section never moves ahead of a shared one.
  await ui.press({ key: 'up:prompt-editor:house-rules' })
  sent = await $.prompt.compose(FACTS)
  expect(sent.sections.map(one => one.id)).toEqual(['intro', 'prompt-editor:house-rules', 'memory', 'env'])
  expect(sent.sections[1]?.text).toBe('Always answer in English.')

  await ui.press({ key: 'section:prompt-editor:house-rules' })
  await ui.press({ key: 'section-toggle' })
  sent = await $.prompt.compose(FACTS)
  expect(sent.sections.map(one => one.id)).toEqual(['intro', 'memory', 'env'])
  await ui.unmount()
})

test('the project layer is written to .claude/prompt-editor.json and wins over Everywhere', async ($, on) => {
  const disk: Disk = new Map()
  world(on, disk, {
    introduced: true,
    config: { sections: { memory: { id: 'memory', mode: 'replace', base: 'Memory rules.', text: 'Global memory.' } } },
  })
  TWO_SESSION(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await openPrompt($)

  await ui.select({ key: 'layer', value: 'project' })
  await ui.press({ key: 'section:memory' })
  expect((await ui.find({ type: 'Input', key: 'section-draft' }))?.props.value).toBe('Global memory.')
  await ui.input({ key: 'section-draft', text: 'Project memory.' })

  const file = disk.get(`${ROOT}/.claude/prompt-editor.json`)?.text ?? ''
  expect(JSON.parse(file).sections.memory.text).toBe('Project memory.')
  const sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'memory')?.text).toBe('Project memory.')
  await ui.unmount()
})

test('context blocks can be rewritten, left out and added; the date stays the engine\'s', async ($, on) => {
  world(on, new Map())
  // Beneath the plugin, standing for the engine: the blocks as it built them.
  on('prompt.context', (_, e) => ({ blocks: e.blocks }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const blocks = [
    { name: 'claudeMd', text: 'Contents of CLAUDE.md: be terse.' },
    { name: 'userEmail', text: 'me@example.com' },
    { name: 'currentDate', text: '2026-12-03' },
  ]
  const raise = () => $.prompt.context({ blocks, instructionFiles: [] })
  expect((await raise()).blocks).toEqual(blocks)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-context' })
  await ui.press({ key: 'block:claudeMd' })
  await ui.input({ key: 'block-draft', text: 'Be verbose.' })
  await ui.press({ key: 'block-back' })
  await ui.press({ key: 'block:userEmail' })
  await ui.press({ key: 'block-drop' })
  await ui.press({ key: 'block-back' })
  await ui.input({ key: 'new-block', text: 'teamNotes' })
  await ui.input({ key: 'block-draft', text: 'Deploys freeze on Fridays.' })
  await ui.press({ key: 'block-back' })
  await ui.press({ key: 'block:currentDate' })
  expect(await ui.find({ type: 'Input', key: 'block-draft' })).toBeUndefined()

  expect((await raise()).blocks).toEqual([
    { name: 'claudeMd', text: 'Be verbose.' },
    { name: 'currentDate', text: '2026-12-03' },
    { name: 'teamnotes', text: 'Deploys freeze on Fridays.' },
  ])
  await ui.unmount()
})

test('tool descriptions: safety text takes added lines only, the rest is yours', async ($, on) => {
  world(on, new Map())
  on('tool.describe', (_, e) => ({ description: e.description }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const provider = { plugin: 'engine', tier: 'core' } as const
  const bash = 'Runs a shell command.\nNever run destructive git commands unasked.'
  const describe = (tool: string, description: string) => $.tool.describe({ tool, description, provider })
  await describe('Bash', bash)
  await describe('Read', 'Reads a file.')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-tools' })
  expect((await ui.find({ type: 'Button', key: 'tool:Bash' }))?.text).toContain('add-only')
  await ui.press({ key: 'tool:Bash' })
  await ui.input({ key: 'tool-draft', text: 'Runs a shell command.' })
  expect((await ui.find({ type: 'Text', text: /^Not saved/ }))?.text).toContain('destructive git')
  await ui.input({ key: 'tool-draft', text: `${bash}\nNever push to main.` })
  await ui.press({ key: 'tool-back' })
  await ui.press({ key: 'tool:Read' })
  await ui.input({ key: 'tool-draft', text: 'Reads one file; prefer it over cat.' })

  expect((await describe('Bash', bash)).description).toBe(`${bash}\nNever push to main.`)
  expect((await describe('Read', 'Reads a file.')).description).toBe('Reads one file; prefer it over cat.')
  await ui.unmount()
})

test('attribution text can be replaced or emptied', async ($, on) => {
  world(on, new Map())
  on('attribution.text', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const raise = () => $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: Claude' })
  expect((await raise()).text).toBe('Co-Authored-By: Claude')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-attribution' })
  await ui.input({ key: 'attribution:commit', text: '' })
  expect((await raise()).text).toBe('')
  await ui.press({ key: 'attribution-revert:commit' })
  expect((await raise()).text).toBe('Co-Authored-By: Claude')
  await ui.unmount()
})

test('a profile saves every edit to a file and loads back over a cleared layer', async ($, on) => {
  const disk: Disk = new Map()
  world(on, disk)
  TWO_SESSION(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await openPrompt($)
  await ui.press({ key: 'section:memory' })
  await ui.input({ key: 'section-draft', text: 'Profiled memory.' })

  await ui.press({ key: 'tab-profiles' })
  await ui.input({ key: 'profile-name', text: 'Terse' })
  const path = `${HOME}/.claude/prompt-editor/profiles/terse.json`
  expect(JSON.parse(disk.get(path)?.text ?? '{}').sections.memory.text).toBe('Profiled memory.')

  await ui.press({ key: 'clear-layer' })
  let sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'memory')?.text).toBe('Memory rules.')
  expect([...disk.keys()].some(key => key.includes('/prompt-editor/history/layers/global-'))).toBe(true)

  await ui.press({ key: 'profile-load:terse' })
  sent = await $.prompt.compose(FACTS)
  expect(sent.sections.find(one => one.id === 'memory')?.text).toBe('Profiled memory.')
  await ui.unmount()
})

test('every tab draws on every surface', async ($, on) => {
  world(on, new Map())
  TWO_SESSION(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const tab of ['files', 'edit', 'prompt', 'context', 'tools', 'attribution', 'profiles']) {
      await ui.press({ key: `tab-${tab}` })
      expect(await ui.find({ type: 'Button', key: `tab-${tab}` })).toBeDefined()
    }
    await ui.press({ key: 'tab-prompt' })
    await ui.press({ key: 'compose' })
    await ui.press({ key: 'to-full' })
    expect((await ui.find({ type: 'Code' }))?.props.source).toContain('Memory rules.')
    await ui.unmount()
  }
})
