// Bulk edit (spec §6.3): one change to several sessions, all or none. Tags and task types are added or removed,
// never replaced; task and project are set. Ratings, notes and titles are never touched.
import type Database from 'better-sqlite3'
import { bulkEditSchema } from '@shared/contract/labels.schema'
import type { BulkEdit, BulkNameChange, BulkUpdateDone, LabelKind } from '@shared/ipc-contract'
import { LABEL_KINDS, LABEL_LIMITS } from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { projectName } from '@main/domains/dashboard/dashboard'
import { KIND_TABLES } from './label-names'
import { nameIdRows } from '@main/store/repositories/labels'
import {
  hasLabelsRow,
  labelsRowInserter,
  labelsToucher,
  linkAdder,
  linkRemover,
  type LinkNameTable,
  sessionLinkCount,
  setSessionProject,
  setSessionTask
} from '@main/store/repositories/session-labels'
import { sessionCwd } from '@main/store/repositories/sessions'
import { inTransaction } from '@main/store/transaction'
import { idFor, pruneUnusedLabels } from './labels'

/** Thrown inside the transaction to roll it back with a typed outcome. */
class Refused extends Error {
  readonly code: 'not_found' | 'too_many'
  constructor(code: 'not_found' | 'too_many') {
    super(code)
    this.code = code
  }
}

/** Returns the validated edit, or null for anything else, including one that changes nothing. */
export function parseBulkEdit(input: unknown): BulkEdit | null {
  return parseInput(bulkEditSchema, input)
}

const LINK_TABLE: Record<'tag' | 'taskType', LinkNameTable> = {
  tag: 'tags',
  taskType: 'task_types'
}

type Names = Record<LabelKind, Map<number, string>>

function allNames(db: Database.Database): Names {
  const of = (kind: LabelKind): Map<number, string> => {
    const { table } = KIND_TABLES[kind]
    return new Map(nameIdRows(db, table).map((r) => [r.id, r.name]))
  }
  return { project: of('project'), taskType: of('taskType'), task: of('task'), tag: of('tag') }
}

/** Names in `a` and not in `b`. */
const missing = (a: Names, b: Names): BulkUpdateDone['created'] =>
  LABEL_KINDS.flatMap((kind) =>
    [...a[kind]].filter(([id]) => !b[kind].has(id)).map(([, n]) => ({ kind, name: n }))
  )

/**
 * Applies the edit in one transaction, creating missing names and pruning unused ones. A missing
 * session, or a list that would pass the limit the detail page accepts, changes nothing.
 */
export function bulkUpdateLabels(
  db: Database.Database,
  e: BulkEdit,
  now: string = new Date().toISOString()
): BulkUpdateDone | 'not_found' | 'too_many' {
  const addRow = labelsRowInserter(db)
  const touch = labelsToucher(db)

  const editLinks = (kind: 'tag' | 'taskType', sessionId: string, c: BulkNameChange): number => {
    const table = LINK_TABLE[kind]
    const remove = linkRemover(db, table)
    const add = linkAdder(db, table, true)
    let changes = 0
    for (const n of c.remove) changes += remove(sessionId, n)
    let added = 0
    for (const n of c.add) added += add(sessionId, idFor(db, table, n))
    const total = sessionLinkCount(db, table, sessionId)
    if (added > 0 && total > LABEL_LIMITS.listItems) throw new Refused('too_many')
    return changes + added
  }

  const run = (): BulkUpdateDone =>
    inTransaction(db, (): BulkUpdateDone => {
      const before = allNames(db)
      let sessions = 0
      for (const id of e.sessionIds) {
        const s = sessionCwd(db, id)
        if (!s) throw new Refused('not_found')
        let changes = editLinks('tag', id, e.tags) + editLinks('taskType', id, e.taskTypes)
        const sets = e.task !== null || e.project !== null
        // A session imported moments ago has no labels row yet. An unknown folder is left for the
        // sync to resolve unless a value has to be stored now (see ensureDefaultLabels).
        if (sets || (changes > 0 && s.cwd !== null)) {
          const has = hasLabelsRow(db, id)
          if (!has) addRow(id, idFor(db, 'projects', e.project ?? projectName(s.cwd)))
          if (!has && e.project !== null) changes++
        }
        if (e.project !== null) {
          changes += setSessionProject(db, id, idFor(db, 'projects', e.project))
        }
        if (e.task !== null) {
          changes += setSessionTask(db, id, idFor(db, 'tasks', e.task))
        }
        if (changes > 0) {
          sessions++
          touch(now, id)
        }
      }
      pruneUnusedLabels(db)
      const after = allNames(db)
      return { sessions, created: missing(after, before), pruned: missing(before, after) }
    })
  try {
    return run()
  } catch (err) {
    if (err instanceof Refused) return err.code
    throw err
  }
}
