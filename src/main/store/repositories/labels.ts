import type Database from 'better-sqlite3'
import { inTransaction } from '../transaction'

/** The label name tables. Identifiers are mapped here so domains never pass raw table names. */
export type NameTable = 'projects' | 'tasks' | 'tags' | 'task_types'

export const ID_OF: Record<NameTable, string> = {
  projects: 'project_id',
  tasks: 'task_id',
  tags: 'tag_id',
  task_types: 'task_type_id'
}

/** The table that links each name table to sessions. */
const LINK_OF: Record<NameTable, string> = {
  projects: 'session_labels',
  tasks: 'session_labels',
  tags: 'session_tags',
  task_types: 'session_task_types'
}

export interface NameOptionRow {
  name: string
  sessions: number
}

/** Every name with the number of sessions using it, most used first. */
export function nameOptionRows(db: Database.Database, table: NameTable): NameOptionRow[] {
  const id = ID_OF[table]
  const link = LINK_OF[table]
  return db
    .prepare(
      `SELECT t.name, COUNT(x.session_id) AS sessions FROM ${table} t
       LEFT JOIN ${link} x ON x.${id} = t.${id}
       GROUP BY t.${id} ORDER BY sessions DESC, t.name COLLATE NOCASE`
    )
    .all() as NameOptionRow[]
}

/** Every name of a table, alphabetical ignoring case. */
export const allNames = (db: Database.Database, table: NameTable): string[] =>
  (
    db.prepare(`SELECT name FROM ${table} ORDER BY name COLLATE NOCASE`).all() as {
      name: string
    }[]
  ).map((r) => r.name)

/** Task type names of one session, alphabetical. */
export const sessionTaskTypeNames = (db: Database.Database, sessionId: string): string[] =>
  (
    db
      .prepare(
        `SELECT k.name FROM session_task_types x JOIN task_types k ON k.task_type_id = x.task_type_id
         WHERE x.session_id = ? ORDER BY k.name COLLATE NOCASE`
      )
      .all(sessionId) as { name: string }[]
  ).map((r) => r.name)

/** Tag names of one session, alphabetical. */
export const sessionTagNames = (db: Database.Database, sessionId: string): string[] =>
  (
    db
      .prepare(
        `SELECT g.name FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
         WHERE x.session_id = ? ORDER BY g.name COLLATE NOCASE`
      )
      .all(sessionId) as { name: string }[]
  ).map((r) => r.name)

export interface SessionNameRow {
  session_id: string
  name: string
}

const marks = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

/** Task type names of the given sessions, alphabetical. */
export const taskTypeNamesFor = (db: Database.Database, sessionIds: string[]): SessionNameRow[] =>
  db
    .prepare(
      `SELECT x.session_id, k.name FROM session_task_types x JOIN task_types k ON k.task_type_id = x.task_type_id
     WHERE x.session_id IN (${marks(sessionIds.length)}) ORDER BY k.name COLLATE NOCASE`
    )
    .all(...sessionIds) as SessionNameRow[]

/** Tag names of the given sessions, alphabetical. */
export const tagNamesFor = (db: Database.Database, sessionIds: string[]): SessionNameRow[] =>
  db
    .prepare(
      `SELECT x.session_id, g.name FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
     WHERE x.session_id IN (${marks(sessionIds.length)}) ORDER BY g.name COLLATE NOCASE`
    )
    .all(...sessionIds) as SessionNameRow[]

/** The id of the name matching `name` ignoring case, or undefined when there is none. */
export const nameIdByName = (
  db: Database.Database,
  table: NameTable,
  name: string
): number | undefined =>
  (
    db
      .prepare(`SELECT ${ID_OF[table]} AS id FROM ${table} WHERE name = ? COLLATE NOCASE`)
      .get(name) as { id: number } | undefined
  )?.id

/** Inserts a name and returns its id. */
export const insertName = (db: Database.Database, table: NameTable, name: string): number =>
  Number(db.prepare(`INSERT INTO ${table} (name) VALUES (?)`).run(name).lastInsertRowid)

/** The id for `name`, creating the row when no name matches ignoring case. */
export function idForName(db: Database.Database, table: NameTable, name: string): number {
  return nameIdByName(db, table, name) ?? insertName(db, table, name)
}

/** Inserts a name the user added in Labels; it is kept until the user deletes it. */
export const insertKeptName = (db: Database.Database, table: NameTable, name: string): void => {
  db.prepare(`INSERT INTO ${table} (name, kept) VALUES (?, 1)`).run(name)
}

export interface NameUsage {
  id: number
  sessions: number
}

/** The name matching `name` ignoring case with the number of sessions linking to it. */
export const nameUsageByName = (
  db: Database.Database,
  table: NameTable,
  name: string
): NameUsage | undefined => {
  const id = ID_OF[table]
  const link = LINK_OF[table]
  return db
    .prepare(
      `SELECT t.${id} AS id, (SELECT COUNT(*) FROM ${link} x WHERE x.${id} = t.${id}) AS sessions
       FROM ${table} t WHERE t.name = ? COLLATE NOCASE`
    )
    .get(name) as NameUsage | undefined
}

/** Sets the name of one row. */
export const renameNameRow = (
  db: Database.Database,
  table: NameTable,
  nameId: number,
  to: string
): void => {
  db.prepare(`UPDATE ${table} SET name = ? WHERE ${ID_OF[table]} = ?`).run(to, nameId)
}

/** Deletes one name; the foreign keys take it off its sessions (restricted for projects). */
export const deleteNameRow = (db: Database.Database, table: NameTable, nameId: number): void => {
  db.prepare(`DELETE FROM ${table} WHERE ${ID_OF[table]} = ?`).run(nameId)
}

export interface NameIdRow {
  id: number
  name: string
}

/** Every id and name of a table. */
export const nameIdRows = (db: Database.Database, table: NameTable): NameIdRow[] =>
  db.prepare(`SELECT ${ID_OF[table]} AS id, name FROM ${table}`).all() as NameIdRow[]

const UNUSED_NAMES_SQL: Record<NameTable, string> = {
  projects:
    'DELETE FROM projects WHERE project_id NOT IN (SELECT project_id FROM session_labels) AND kept = 0',
  tasks:
    'DELETE FROM tasks WHERE task_id NOT IN (SELECT task_id FROM session_labels WHERE task_id IS NOT NULL) AND kept = 0',
  tags: 'DELETE FROM tags WHERE tag_id NOT IN (SELECT tag_id FROM session_tags) AND kept = 0',
  task_types:
    'DELETE FROM task_types WHERE task_type_id NOT IN (SELECT task_type_id FROM session_task_types) AND kept = 0'
}

/** Deletes the names of one table that no session uses and the user did not add (kept = 0). Returns the count. */
export const deleteUnusedNames = (db: Database.Database, table: NameTable): number =>
  db.prepare(UNUSED_NAMES_SQL[table]).run().changes

/** Deletes every name no session uses (and the user did not add) from the four name tables, in one transaction. */
export const pruneUnusedNames = (db: Database.Database): number =>
  inTransaction(
    db,
    () =>
      deleteUnusedNames(db, 'projects') +
      deleteUnusedNames(db, 'tasks') +
      deleteUnusedNames(db, 'tags') +
      deleteUnusedNames(db, 'task_types')
  )
