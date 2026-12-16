import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { PromptEditorView } from '../types'

// Change a shape tag when that value's fields change: the tag declines what
// an earlier version stored, which outlives a reload.
const view = atom({ plugin: 'prompt-editor', key: 'view' } as const, 'files')
const notice = atom({ plugin: 'prompt-editor', key: 'notice' } as const, '')

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function say($: EngineInterface, text: string): Promise<void> {
  await update($, notice, () => text)
}

export async function go($: EngineInterface, next: PromptEditorView): Promise<void> {
  await update($, view, () => next)
  await say($, '')
}
