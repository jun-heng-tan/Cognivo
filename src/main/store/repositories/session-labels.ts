import type Database from 'better-sqlite3'
import { ID_OF } from './labels'

/** The name tables linked to a session many-to-many. */
export type LinkNameTable = 'tags' | 'task_types'

const LINK_TABLE: Record<LinkNameTable, string> = {
  tags: 'session_tags',
  task_types: 'session_task_types'
}

export interface UnlabelledSession {
  session_id: string
  cwd: string | null
}

/**
 * Sessions with no labels row, except one whose folder is still unknown while its file is only
 * partly read (so a cancelled import does not pin it to "Unknown").
 */
export const unlabelledSessions = (db: Database.Database): UnlabelledSession[] =>
  db
    .prepare(
      `SELECT s.session_id, s.cwd FROM sessions s
       LEFT JOIN source_files f ON f.path = s.source_path
       WHERE NOT EXISTS (SELECT 1 FROM session_labels l WHERE l.session_id = s.session_id)
         AND NOT (s.cwd IS NULL AND f.bytes_read IS NOT NULL AND f.bytes_read < f.size_bytes)`
    )
    .all() as UnlabelledSession[]

/** True when the session has a labels row. */
export const hasLabelsRow = (db: Database.Database, sessionId: string): boolean =>
  db.prepare('SELECT 1 FROM session_labels WHERE session_id = ?').get(sessionId) !== undefined

/** Prepares once the insert of a labels row holding only a project; returns the number of rows created. */
export function labelsRowInserter(
  db: Database.Database
): (sessionId: string, projectId: number) => number {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO session_labels (session_id, project_id) VALUES (?, ?)'
  )
  return (sessionId, projectId) => insert.run(sessionId, projectId).changes
}

/** Prepares once the update that stamps a labels row as changed. */
export function labelsToucher(db: Database.Database): (now: string, sessionId: string) => void {
  const touch = db.prepare('UPDATE session_labels SET updated_at = ? WHERE session_id = ?')
  return (now, sessionId) => {
    touch.run(now, sessionId)
  }
}

/** Sets the project; returns 1 when it changed. */
export const setSessionProject = (
  db: Database.Database,
  sessionId: string,
  projectId: number
): number =>
  db
    .prepare('UPDATE session_labels SET project_id = ? WHERE session_id = ? AND project_id <> ?')
    .run(projectId, sessionId, projectId).changes

/** Sets the task; returns 1 when it changed. */
export const setSessionTask = (db: Database.Database, sessionId: string, taskId: number): number =>
  db
    .prepare('UPDATE session_labels SET task_id = ? WHERE session_id = ? AND task_id IS NOT ?')
    .run(taskId, sessionId, taskId).changes

export interface LabelsRow {
  sessionId: string
  title: string | null
  projectId: number
  taskId: number | null
  rating: number | null
  note: string | null
  now: string
}

/** Inserts or replaces every field of the labels row of a session. */
export const upsertLabelsRow = (db: Database.Database, row: LabelsRow): void => {
  db.prepare(
    `INSERT INTO session_labels (session_id, title_override, project_id, task_id, rating, rating_note, updated_at)
       VALUES (@sessionId, @title, @projectId, @taskId, @rating, @note, @now)
       ON CONFLICT (session_id) DO UPDATE SET
         title_override = excluded.title_override, project_id = excluded.project_id,
         task_id = excluded.task_id, rating = excluded.rating, rating_note = excluded.rating_note,
         updated_at = excluded.updated_at`
  ).run(row)
}

/** Removes every link of a session to the names of one table. */
export const clearSessionLinks = (
  db: Database.Database,
  table: LinkNameTable,
  sessionId: string
): void => {
  db.prepare(`DELETE FROM ${LINK_TABLE[table]} WHERE session_id = ?`).run(sessionId)
}

/** Prepares once the insert of a link between a session and a name; returns the number of rows created. */
export function linkAdder(
  db: Database.Database,
  table: LinkNameTable,
  orIgnore = false
): (sessionId: string, nameId: number) => number {
  const insert = db.prepare(
    `INSERT${orIgnore ? ' OR IGNORE' : ''} INTO ${LINK_TABLE[table]} (session_id, ${ID_OF[table]}) VALUES (?, ?)`
  )
  return (sessionId, nameId) => insert.run(sessionId, nameId).changes
}

/** Prepares once the removal of a session's link to the name matching `name` ignoring case. */
export function linkRemover(
  db: Database.Database,
  table: LinkNameTable
): (sessionId: string, name: string) => number {
  const id = ID_OF[table]
  const remove = db.prepare(
    `DELETE FROM ${LINK_TABLE[table]} WHERE session_id = ?
         AND ${id} IN (SELECT ${id} FROM ${table} WHERE name = ? COLLATE NOCASE)`
  )
  return (sessionId, name) => remove.run(sessionId, name).changes
}

/** The number of names of one table linked to a session. */
export const sessionLinkCount = (
  db: Database.Database,
  table: LinkNameTable,
  sessionId: string
): number =>
  (
    db
      .prepare(`SELECT COUNT(*) AS n FROM ${LINK_TABLE[table]} WHERE session_id = ?`)
      .get(sessionId) as { n: number }
  ).n
