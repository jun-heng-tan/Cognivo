// The bulk edit's staged changes. Pure helpers plus one hook; nothing is saved here (see BulkEditDialog's Update).
import { useCallback, useMemo, useState } from 'react'
import type { BulkEdit, BulkNameChange, LabelKind } from '../../../../../shared/ipc-contract'

/** Dialog order. */
export const BULK_KINDS = ['tag', 'taskType', 'task', 'project'] as const satisfies LabelKind[]

/** '' means no change. */
export interface BulkDraft {
  tag: BulkNameChange
  taskType: BulkNameChange
  task: string
  project: string
}

export const EMPTY_DRAFT: BulkDraft = {
  tag: { add: [], remove: [] },
  taskType: { add: [], remove: [] },
  task: '',
  project: ''
}

export const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export function isStaged(d: BulkDraft, kind: LabelKind): boolean {
  if (kind === 'task' || kind === 'project') return d[kind] !== ''
  return d[kind].add.length + d[kind].remove.length > 0
}

export const stagedKinds = (d: BulkDraft): LabelKind[] => BULK_KINDS.filter((k) => isStaged(d, k))

/** Sets one list; a name in it leaves the opposite list. */
export function stageNames(
  d: BulkDraft,
  kind: 'tag' | 'taskType',
  mode: keyof BulkNameChange,
  names: string[]
): BulkDraft {
  const other = mode === 'add' ? 'remove' : 'add'
  const rest = d[kind][other].filter((o) => !names.some((n) => same(n, o)))
  const change = mode === 'add' ? { add: names, remove: rest } : { add: rest, remove: names }
  return { ...d, [kind]: change }
}

export const toBulkEdit = (sessionIds: string[], d: BulkDraft): BulkEdit => ({
  sessionIds,
  tags: d.tag,
  taskTypes: d.taskType,
  task: d.task === '' ? null : d.task,
  project: d.project === '' ? null : d.project
})

export interface BulkDraftState {
  draft: BulkDraft
  staged: LabelKind[]
  setNames: (kind: 'tag' | 'taskType', mode: keyof BulkNameChange, names: string[]) => void
  setOne: (kind: 'task' | 'project', name: string) => void
  discard: () => void
}

export function useBulkDraft(): BulkDraftState {
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const setNames = useCallback<BulkDraftState['setNames']>(
    (kind, mode, names) => setDraft((d) => stageNames(d, kind, mode, names)),
    []
  )
  const setOne = useCallback<BulkDraftState['setOne']>(
    (kind, name) => setDraft((d) => ({ ...d, [kind]: name })),
    []
  )
  const discard = useCallback(() => setDraft(EMPTY_DRAFT), [])
  const staged = useMemo(() => stagedKinds(draft), [draft])
  return { draft, staged, setNames, setOne, discard }
}
