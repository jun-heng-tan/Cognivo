// What a staged bulk edit would do to the selected sessions, for the confirmation and the toast. Pure.
import type {
  BulkUpdateDone,
  LabelKind,
  LabelSummary,
  SessionCard
} from '../../../../../shared/ipc-contract'
import { findName } from '../../../components/ui/name-menu'
import { KIND_TEXT, sessionsText } from '../../../lib/label-kinds'
import { same, stagedKinds, type BulkDraft } from './useBulkDraft'

type LabelledCard = Pick<SessionCard, 'project' | 'task' | 'taskTypes' | 'tags'>

/** The names of one kind on a session. */
export function namesOn(card: LabelledCard, kind: LabelKind): string[] {
  switch (kind) {
    case 'project':
      return [card.project]
    case 'task':
      return card.task === null ? [] : [card.task]
    case 'taskType':
      return card.taskTypes
    case 'tag':
      return card.tags
  }
}

export const usedBy = (cards: readonly LabelledCard[], kind: LabelKind, name: string): number =>
  cards.filter((c) => namesOn(c, kind).some((n) => same(n, name))).length

/** Names of one kind on any selected session, with how many have each. */
export function namesInSelection(
  cards: readonly LabelledCard[],
  kind: LabelKind
): { name: string; count: number }[] {
  const names: string[] = []
  for (const c of cards)
    for (const n of namesOn(c, kind)) if (!names.some((x) => same(x, n))) names.push(n)
  return names
    .map((name) => ({ name, count: usedBy(cards, kind, name) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

export interface ReviewLine {
  kind: LabelKind
  change: string
  effect: string
  /** The name does not exist yet and is created on Update. */
  isNew: boolean
}

export function reviewLines(
  draft: BulkDraft,
  cards: readonly LabelledCard[],
  names: LabelSummary
): ReviewLine[] {
  const total = cards.length
  return stagedKinds(draft).flatMap((kind): ReviewLine[] => {
    const one = KIND_TEXT[kind].one
    const isNew = (name: string): boolean => !findName(names[kind], name)
    if (kind === 'task' || kind === 'project') {
      const name = draft[kind]
      const match = usedBy(cards, kind, name)
      const replaced =
        kind === 'task' ? cards.filter((c) => c.task !== null && !same(c.task, name)).length : 0
      const effect =
        match === total
          ? 'No change. All already have it.'
          : `${sessionsText(total - match)} ${total - match === 1 ? 'changes' : 'change'}` +
            (replaced > 0 ? `, replacing the task on ${replaced}` : '') +
            (match > 0 ? `. ${match} already ${match === 1 ? 'has' : 'have'} it.` : '.')
      return [{ kind, change: `Set ${one} to “${name}”`, effect, isNew: isNew(name) }]
    }
    return [
      ...draft[kind].add.map((name) => {
        const have = usedBy(cards, kind, name)
        return {
          kind,
          change: `Add ${one} “${name}”`,
          effect:
            have === total
              ? 'No change. All already have it.'
              : `Added to ${sessionsText(total - have)}.` +
                (have > 0 ? ` ${have} already ${have === 1 ? 'has' : 'have'} it.` : ''),
          isNew: isNew(name)
        }
      }),
      ...draft[kind].remove.map((name) => ({
        kind,
        change: `Remove ${one} “${name}”`,
        effect: `Removed from ${sessionsText(usedBy(cards, kind, name))}.`,
        isNew: false
      }))
    ]
  })
}

/** The short state of one field in the dialog's field list. */
export function stagedSummary(draft: BulkDraft, kind: LabelKind): string {
  if (kind === 'task' || kind === 'project')
    return draft[kind] === '' ? 'No change' : `Set to “${draft[kind]}”`
  const { add, remove } = draft[kind]
  const parts = [
    ...(add.length > 0 ? [`${add.length} to add`] : []),
    ...(remove.length > 0 ? [`${remove.length} to remove`] : [])
  ]
  return parts.length > 0 ? parts.join(', ') : 'No change'
}

/** The toast's second line, or undefined when no name was created or removed. */
export function createdAndPruned(done: BulkUpdateDone): string | undefined {
  const list = (names: BulkUpdateDone['created']): string =>
    names.map((n) => `${KIND_TEXT[n.kind].one} “${n.name}”`).join(', ')
  const parts = [
    ...(done.created.length > 0 ? [`Created ${list(done.created)}.`] : []),
    ...(done.pruned.length > 0 ? [`Removed unused ${list(done.pruned)}.`] : [])
  ]
  return parts.length > 0 ? parts.join(' ') : undefined
}
