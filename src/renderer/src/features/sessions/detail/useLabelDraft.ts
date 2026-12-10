// The label rail's edit state: what was saved, what is being edited, and what differs.
// Pure helpers plus one hook; nothing is saved here (see SessionDetail's Update).
import { useCallback, useMemo, useState } from 'react'
import type { LabelUpdate, SessionLabels } from '../../../../../shared/ipc-contract'
import { findName, normalizeName, type NameOption } from '../../../components/ui/name-menu'

/** Text fields are plain strings while editing; '' means none. */
export interface Draft {
  title: string
  project: string
  taskTypes: string[]
  task: string
  tags: string[]
  rating: number | null
  note: string
}

export type DraftKey = keyof Draft

/** Rail order. */
export const DRAFT_KEYS: readonly DraftKey[] = [
  'title',
  'project',
  'taskTypes',
  'task',
  'tags',
  'rating',
  'note'
]

export const PROJECT_PROBLEM = 'Choose or type a project. Every session belongs to one.'

export function fromLabels(l: SessionLabels): Draft {
  return {
    title: l.title ?? '',
    project: l.project,
    taskTypes: [...l.taskTypes],
    task: l.task ?? '',
    tags: [...l.tags],
    rating: l.rating,
    note: l.note ?? ''
  }
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x) => b.some((y) => y.toLowerCase() === x.toLowerCase()))

/** Lists compare as sets ignoring case; text compares after collapsing whitespace. */
export function fieldChanged(key: DraftKey, draft: Draft, saved: Draft): boolean {
  const d = draft[key]
  const s = saved[key]
  if (Array.isArray(d) && Array.isArray(s)) return !sameList(d, s)
  if (key === 'note') return (d as string).trim() !== (s as string).trim()
  if (typeof d === 'string' && typeof s === 'string') return normalizeName(d) !== normalizeName(s)
  return d !== s
}

export const dirtyKeys = (draft: Draft, saved: Draft): DraftKey[] =>
  DRAFT_KEYS.filter((k) => fieldChanged(k, draft, saved))

/** Why Update cannot run, or null. */
export const draftProblem = (draft: Draft): string | null =>
  normalizeName(draft.project) === '' ? PROJECT_PROBLEM : null

/** True when `name` is set and matches no existing option: it is created on Update. */
export const isNewName = (options: readonly NameOption[], name: string): boolean =>
  normalizeName(name) !== '' && !findName(options, name)

export function toUpdate(sessionId: string, d: Draft): LabelUpdate {
  const title = normalizeName(d.title)
  const task = normalizeName(d.task)
  const note = d.note.trim()
  return {
    sessionId,
    title: title === '' ? null : title,
    project: normalizeName(d.project),
    task: task === '' ? null : task,
    taskTypes: d.taskTypes,
    tags: d.tags,
    rating: d.rating,
    note: note === '' ? null : note
  }
}

export interface LabelDraft {
  draft: Draft
  saved: Draft
  dirty: DraftKey[]
  problem: string | null
  set: <K extends DraftKey>(key: K, value: Draft[K]) => void
  discard: () => void
  /** After a save: the new saved values, and the draft follows them. */
  reset: (labels: SessionLabels) => void
}

export function useLabelDraft(initial: SessionLabels): LabelDraft {
  const [saved, setSaved] = useState(() => fromLabels(initial))
  const [draft, setDraft] = useState(saved)
  const set = useCallback(
    <K extends DraftKey>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value })),
    []
  )
  const discard = useCallback(() => setDraft(saved), [saved])
  const reset = useCallback((labels: SessionLabels) => {
    const next = fromLabels(labels)
    setSaved(next)
    setDraft(next)
  }, [])
  const dirty = useMemo(() => dirtyKeys(draft, saved), [draft, saved])
  return { draft, saved, dirty, problem: draftProblem(draft), set, discard, reset }
}
