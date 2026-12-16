export type PromptEditorView =
  | 'files'
  | 'new'
  | 'edit'
  | 'history'
  | 'prompt'
  | 'section'
  | 'full'
  | 'context'
  | 'block'
  | 'tools'
  | 'tool'
  | 'attribution'
  | 'profiles'

export type PromptEditorInsert = { after: number; anchor: string; lines: string[] }

export type PromptEditorEdit =
  | { id: string; mode: 'replace'; base: string; text: string }
  | { id: string; mode: 'insert'; base: string; inserts: PromptEditorInsert[] }
  | { id: string; mode: 'drop'; base: string }

/** A section or context block of the person's own. */
export type PromptEditorCustom = { id: string; title: string; text: string; isOn: boolean }

export type PromptEditorBlockEdit = { mode: 'replace'; text: string } | { mode: 'drop' }

export type PromptEditorAttributionKind = 'commit' | 'pr'

/**
 * Everything the mod changes, kept in the store ("Everywhere") and in a
 * project's `.claude/prompt-editor.json` ("This project"), which wins per key.
 */
export type PromptEditorConfig = {
  version: 1
  sections: Record<string, PromptEditorEdit>
  custom: PromptEditorCustom[]
  order: string[]
  context: Record<string, PromptEditorBlockEdit>
  contextCustom: PromptEditorCustom[]
  tools: Record<string, PromptEditorEdit>
  attribution: Partial<Record<PromptEditorAttributionKind, string>>
}

export type PromptEditorLayer = 'global' | 'project'

export type PromptEditorGroup =
  | 'instructions'
  | 'output-styles'
  | 'agents'
  | 'rules'
  | 'skills'
  | 'commands'
  | 'memory'

export type PromptEditorScope = 'managed' | 'user' | 'project' | 'local' | 'memory'

export type PromptEditorPlaces = { home: string; config: string; root: string }

export type PromptEditorFile = {
  path: string
  label: string
  group: PromptEditorGroup
  scope: PromptEditorScope
  isOnDisk: boolean
  isLoaded: boolean
  size: number
}

export type PromptEditorOpen = {
  path: string
  label: string
  group: PromptEditorGroup
  scope: PromptEditorScope
  saved: string
  draft: string
  mtimeMs: number
  diskMtimeMs: number | null
}

/** One section of the system prompt as the engine composed it, before any edit. */
export type PromptEditorSection = {
  id: string
  scope: 'shared' | 'session'
  text: string
}

export type PromptEditorPrompt = {
  sections: PromptEditorSection[]
  outputStyle: string
  at: number
}

export type PromptEditorBlock = { name: string; text: string }

export type PromptEditorBackup = {
  path: string
  name: string
  size: number
}

export type PromptEditorLoaded = { path: string; kind: string }

/** What one of the editors (section, block, tool) holds while it is open. */
export type PromptEditorDraft = {
  kind: 'section' | 'custom' | 'block' | 'custom-block' | 'tool'
  id: string
  title: string
  text: string
}

export type PromptEditorProfile = { name: string; path: string; size: number }

declare module 'claude-code' {
  interface PluginState {
    'prompt-editor': {
      view: PromptEditorView
      notice: string
      places: Shaped<PromptEditorPlaces | null>
      files: Shaped<PromptEditorFile[]>
      loaded: Shaped<PromptEditorLoaded[]>
      open: Shaped<PromptEditorOpen | null>
      prompt: Shaped<PromptEditorPrompt | null>
      backups: Shaped<PromptEditorBackup[]>
      newKind: string
      newName: string
      layer: PromptEditorLayer
      globalConfig: Shaped<PromptEditorConfig>
      projectConfig: Shaped<PromptEditorConfig | null>
      draft: Shaped<PromptEditorDraft | null>
      contextBase: Shaped<PromptEditorBlock[]>
      toolBase: Shaped<Record<string, string>>
      toolFilter: string
      attributionBase: Shaped<Partial<Record<PromptEditorAttributionKind, string>>>
      profiles: Shaped<PromptEditorProfile[]>
      profileName: string
    }
  }
}
