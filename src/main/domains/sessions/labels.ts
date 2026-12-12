// User labels for sessions: the default project after import, the one-transaction update from the detail page,
// and pruning names no session uses. Pure: takes a better-sqlite3 write connection. Names match ignoring case
// (the unique indexes are COLLATE NOCASE) and keep the spelling that was stored first.
import type Database from 'better-sqlite3'
import { labelUpdateSchema } from '@shared/contract/labels.schema'
import type { LabelUpdate } from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { projectName } from '@main/domains/dashboard/dashboard'
import {
  deleteUnusedNames,
  ID_OF as STORE_ID_OF,
  idForName,
  type NameTable as StoreNameTable
} from '@main/store/repositories/labels'
import {
  clearSessionLinks,
  labelsRowInserter,
  linkAdder,
  unlabelledSessions,
  upsertLabelsRow
} from '@main/store/repositories/session-labels'
import { sessionExists } from '@main/store/repositories/sessions'
import { inTransaction } from '@main/store/transaction'

export type NameTable = StoreNameTable
export const ID_OF: Record<NameTable, string> = STORE_ID_OF

/** The id for `name`, creating the row when no name matches ignoring case. */
export const idFor = (db: Database.Database, table: NameTable, name: string): number =>
  idForName(db, table, name)

/**
 * Gives every session without labels the project named after its folder (spec §5, plan D1 and D12).
 * Never touches an existing row. Skips a session whose folder is still unknown while its file is only
 * partly read, so a cancelled import does not pin it to "Unknown". Returns the number of rows created.
 */
export function ensureDefaultLabels(db: Database.Database): number {
  const rows = unlabelledSessions(db)
  if (rows.length === 0) return 0
  const insert = labelsRowInserter(db)
  let created = 0
  inTransaction(db, () => {
    for (const r of rows) {
      created += insert(r.session_id, idFor(db, 'projects', projectName(r.cwd)))
    }
  })
  return created
}

/**
 * Deletes projects, tasks, tags and task types that no session uses, except names the user
 * added in Labels (kept = 1, plan D15). Returns the number removed.
 */
export function pruneUnusedLabels(db: Database.Database): number {
  return inTransaction(
    db,
    () =>
      deleteUnusedNames(db, 'projects') +
      deleteUnusedNames(db, 'tasks') +
      deleteUnusedNames(db, 'tags') +
      deleteUnusedNames(db, 'task_types')
  )
}

/** Default labels, then pruning. Run after every import and retention pass. */
export function syncLabels(db: Database.Database): { created: number; pruned: number } {
  const created = ensureDefaultLabels(db)
  return { created, pruned: pruneUnusedLabels(db) }
}

/** Returns the validated update, or null for anything else. */
export function parseLabelUpdate(input: unknown): LabelUpdate | null {
  return parseInput(labelUpdateSchema, input)
}

/**
 * Saves every field in one transaction (spec §7, §11.7): creates missing names, replaces the tag and
 * task-type links, then prunes. Either everything changes or nothing does.
 */
export function updateSessionLabels(
  db: Database.Database,
  u: LabelUpdate,
  now: string = new Date().toISOString()
): 'ok' | 'not_found' {
  return inTransaction(db, (): 'ok' | 'not_found' => {
    if (!sessionExists(db, u.sessionId)) return 'not_found'
    const projectId = idFor(db, 'projects', u.project)
    const taskId = u.task === null ? null : idFor(db, 'tasks', u.task)
    upsertLabelsRow(db, {
      sessionId: u.sessionId,
      title: u.title,
      projectId,
      taskId,
      rating: u.rating,
      note: u.note,
      now
    })
    clearSessionLinks(db, 'tags', u.sessionId)
    const addTag = linkAdder(db, 'tags')
    for (const t of u.tags) addTag(u.sessionId, idFor(db, 'tags', t))
    clearSessionLinks(db, 'task_types', u.sessionId)
    const addType = linkAdder(db, 'task_types')
    for (const t of u.taskTypes) addType(u.sessionId, idFor(db, 'task_types', t))
    pruneUnusedLabels(db)
    return 'ok'
  })
}
