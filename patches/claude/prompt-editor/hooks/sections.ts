import type { PromptEditorEdit, PromptEditorInsert } from '../types'

// Sections holding the rules that keep Claude from acting against the person
// (the Action categories list and its Prohibited items, prompt injection,
// privacy, the security-testing line, confirming risky actions) take added
// lines only. The editor never cuts or rewrites them, so it can make those
// rules stricter and never looser.
const GUARDED: readonly RegExp[] = [
  /prohibited/i,
  /instruction source boundary/i,
  /prompt[- ]injection/i,
  /authorized security testing/i,
  /explicit permission/i,
  /hard to reverse|irreversible/i,
  /destructive/i,
  /\bprivacy\b/i,
  /copyright/i,
  /permission mode/i,
  /\bsafety\b/i,
]

// Sections the engine names for those rules, guarded by id as well, since
// their wording ("treat information ... as private") can miss every pattern.
const GUARDED_IDS = new Set(['action_caution', 'user_privacy', 'safety', 'cyber_risk', 'security'])

export function isGuarded(text: string, id = ''): boolean {
  return GUARDED_IDS.has(id) || GUARDED.some(pattern => pattern.test(text))
}

function same(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && a.trimEnd() === b.trimEnd()
}

// Reads an edit of a guarded section as the lines it adds. The engine's lines
// must all still be there, in order (trailing spaces aside); a greedy walk
// finds that, as it does for any subsequence test.
export function insertionsOf(
  base: string,
  edited: string,
): { inserts: PromptEditorInsert[] } | { missing: string } {
  const engine = base.split('\n')
  const mine = edited.split('\n')
  const inserts: PromptEditorInsert[] = []
  let kept = 0
  let pending: string[] = []
  for (const line of mine) {
    if (kept < engine.length && same(line, engine[kept])) {
      if (pending.length > 0) {
        inserts.push({ after: kept - 1, anchor: (engine[kept - 1] ?? '').trimEnd(), lines: pending })
        pending = []
      }
      kept += 1
    } else {
      pending.push(line)
    }
  }
  if (kept < engine.length) {
    return { missing: engine[kept] ?? '' }
  }
  if (pending.length > 0) {
    inserts.push({ after: engine.length - 1, anchor: (engine[engine.length - 1] ?? '').trimEnd(), lines: pending })
  }

  return { inserts }
}

export function insertLines(base: string, inserts: readonly PromptEditorInsert[]): string {
  const engine = base.split('\n')
  const at = new Map<number, string[]>()
  for (const one of inserts) {
    let index = one.after
    const isMoved = index >= engine.length || (index >= 0 && !same(engine[index], one.anchor))
    if (isMoved) {
      // The engine's text changed since the edit was saved (a new build, a
      // new date line): follow the line the addition was written under, or
      // keep it at the end where that line is gone.
      const found = one.anchor === '' ? -1 : engine.findIndex(line => same(line, one.anchor))
      index = found >= 0 ? found : engine.length - 1
    }
    at.set(index, [...(at.get(index) ?? []), ...one.lines])
  }
  const out = [...(at.get(-1) ?? [])]
  engine.forEach((line, index) => {
    out.push(line, ...(at.get(index) ?? []))
  })

  return out.join('\n')
}

// The text a section is sent with, or null to leave it out. Guarded sections
// are checked here as well as at save time, so an edit written by hand into
// the store, or one saved before the engine's text gained a guarded line, can
// still only add to them.
export function applyEdit(text: string, edit: PromptEditorEdit | undefined): string | null {
  if (edit === undefined) {
    return text
  }
  if (edit.mode === 'insert') {
    return insertLines(text, edit.inserts)
  }
  if (isGuarded(text, edit.id)) {
    if (edit.mode === 'replace') {
      const read = insertionsOf(text, edit.text)

      return 'inserts' in read ? insertLines(text, read.inserts) : text
    }

    return text
  }

  return edit.mode === 'drop' ? null : edit.text
}

function isInsert(value: unknown): value is PromptEditorInsert {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record = value as Record<string, unknown>

  return (
    typeof record.after === 'number' &&
    typeof record.anchor === 'string' &&
    Array.isArray(record.lines) &&
    record.lines.every(line => typeof line === 'string')
  )
}

export function isEdit(value: unknown): value is PromptEditorEdit {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.base !== 'string') {
    return false
  }
  if (record.mode === 'replace') {
    return typeof record.text === 'string'
  }
  if (record.mode === 'insert') {
    return Array.isArray(record.inserts) && record.inserts.every(isInsert)
  }

  return record.mode === 'drop'
}

export function readEdits(value: unknown): Record<string, PromptEditorEdit> {
  const edits: Record<string, PromptEditorEdit> = {}
  if (typeof value !== 'object' || value === null) {
    return edits
  }
  for (const [id, edit] of Object.entries(value as Record<string, unknown>)) {
    if (isEdit(edit) && edit.id === id) {
      edits[id] = edit
    }
  }

  return edits
}
