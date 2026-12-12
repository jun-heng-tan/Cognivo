// User labels for sessions: the default project after import, the one-transaction update from the detail page,
// and pruning names no session uses. Pure: takes a better-sqlite3 write connection. Names match ignoring case
// (the unique indexes are COLLATE NOCASE) and keep the spelling that was stored first.
import type Database from 'better-sqlite3'
import { labelUpdateSchema } from '@shared/contract/labels.schema'
import type { LabelUpdate } from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { projectName } from '@main/domains/dashboard/dashboard'

export type NameTable = 'projects' | 'tasks' | 'tags' | 'task_types'
export const ID_OF: Record<NameTable, string> = {
  projects: 'project_id',
  tasks: 'task_id',
  tags: 'tag_id',
  task_types: 'task_type_id'
}

/** The id for `name`, creating the row when no name matches ignoring case. */
export function idFor(db: Database.Database, table: NameTable, name: string): number {
  const id = ID_OF[table]
  const hit = db
    .prepare(`SELECT ${id} AS id FROM ${table} WHERE name = ? COLLATE NOCASE`)
    .get(name) as { id: number } | undefined
  if (hit) return hit.id
  return Number(db.prepare(`INSERT INTO ${table} (name) VALUES (?)`).run(name).lastInsertRowid)
}

/**
 * Gives every session without labels the project named after its folder (spec §5, plan D1 and D12).
 * Never touches an existing row. Skips a session whose folder is still unknown while its file is only
 * partly read, so a cancelled import does not pin it to "Unknown". Returns the number of rows created.
 */
export function ensureDefaultLabels(db: Database.Database): number {
  const rows = db
    .prepare(
      `SELECT s.session_id, s.cwd FROM sessions s
       LEFT JOIN source_files f ON f.path = s.source_path
       WHERE NOT EXISTS (SELECT 1 FROM session_labels l WHERE l.session_id = s.session_id)
         AND NOT (s.cwd IS NULL AND f.bytes_read IS NOT NULL AND f.bytes_read < f.size_bytes)`
    )
    .all() as { session_id: string; cwd: string | null }[]
  if (rows.length === 0) return 0
  const insert = db.prepare(
    'INSERT OR IGNORE INTO session_labels (session_id, project_id) VALUES (?, ?)'
  )
  let created = 0
  db.transaction(() => {
    for (const r of rows) {
      created += insert.run(r.session_id, idFor(db, 'projects', projectName(r.cwd))).changes
    }
  })()
  return created
}

/**
 * Deletes projects, tasks, tags and task types that no session uses, except names the user
 * added in Labels (kept = 1, plan D15). Returns the number removed.
 */
export function pruneUnusedLabels(db: Database.Database): number {
  return db.transaction(
    () =>
      db
        .prepare(
          'DELETE FROM projects WHERE project_id NOT IN (SELECT project_id FROM session_labels) AND kept = 0'
        )
        .run().changes +
      db
        .prepare(
          'DELETE FROM tasks WHERE task_id NOT IN (SELECT task_id FROM session_labels WHERE task_id IS NOT NULL) AND kept = 0'
        )
        .run().changes +
      db
        .prepare(
          'DELETE FROM tags WHERE tag_id NOT IN (SELECT tag_id FROM session_tags) AND kept = 0'
        )
        .run().changes +
      db
        .prepare(
          'DELETE FROM task_types WHERE task_type_id NOT IN (SELECT task_type_id FROM session_task_types) AND kept = 0'
        )
        .run().changes
  )()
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
  return db.transaction((): 'ok' | 'not_found' => {
    const exists = db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(u.sessionId)
    if (!exists) return 'not_found'
    const projectId = idFor(db, 'projects', u.project)
    const taskId = u.task === null ? null : idFor(db, 'tasks', u.task)
    db.prepare(
      `INSERT INTO session_labels (session_id, title_override, project_id, task_id, rating, rating_note, updated_at)
       VALUES (@sessionId, @title, @projectId, @taskId, @rating, @note, @now)
       ON CONFLICT (session_id) DO UPDATE SET
         title_override = excluded.title_override, project_id = excluded.project_id,
         task_id = excluded.task_id, rating = excluded.rating, rating_note = excluded.rating_note,
         updated_at = excluded.updated_at`
    ).run({
      sessionId: u.sessionId,
      title: u.title,
      projectId,
      taskId,
      rating: u.rating,
      note: u.note,
      now
    })
    db.prepare('DELETE FROM session_tags WHERE session_id = ?').run(u.sessionId)
    const addTag = db.prepare('INSERT INTO session_tags (session_id, tag_id) VALUES (?, ?)')
    for (const t of u.tags) addTag.run(u.sessionId, idFor(db, 'tags', t))
    db.prepare('DELETE FROM session_task_types WHERE session_id = ?').run(u.sessionId)
    const addType = db.prepare(
      'INSERT INTO session_task_types (session_id, task_type_id) VALUES (?, ?)'
    )
    for (const t of u.taskTypes) addType.run(u.sessionId, idFor(db, 'task_types', t))
    pruneUnusedLabels(db)
    return 'ok'
  })()
}
