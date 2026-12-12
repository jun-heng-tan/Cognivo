// Bulk edit (spec §6.3): one change to several sessions, all or none. Tags and task types are added or removed,
// never replaced; task and project are set. Ratings, notes and titles are never touched.
import type Database from 'better-sqlite3'
import type { BulkEdit, BulkNameChange, BulkUpdateDone, LabelKind } from '@shared/ipc-contract'
import { LABEL_KINDS, LABEL_LIMITS, SESSION_PAGE_SIZE } from '@shared/ipc-contract'
import { projectName } from '@main/domains/dashboard/dashboard'
import { KIND_TABLES } from './label-names'
import { ID_OF, idFor, name, nameList, pruneUnusedLabels } from './labels'

/** Thrown inside the transaction to roll it back with a typed outcome. */
class Refused extends Error {
  readonly code: 'not_found' | 'too_many'
  constructor(code: 'not_found' | 'too_many') {
    super(code)
    this.code = code
  }
}

function listChange(v: unknown): BulkNameChange | null {
  if (typeof v !== 'object' || v === null) return null
  const { add, remove } = v as Record<string, unknown>
  const a = nameList(add)
  const r = nameList(remove)
  if (a === null || r === null) return null
  const added = new Set(a.map((n) => n.toLowerCase()))
  return r.some((n) => added.has(n.toLowerCase())) ? null : { add: a, remove: r }
}

/** Returns the validated edit, or null for anything else, including one that changes nothing. */
export function parseBulkEdit(input: unknown): BulkEdit | null {
  if (typeof input !== 'object' || input === null) return null
  const { sessionIds, tags, taskTypes, task, project } = input as Record<string, unknown>
  if (!Array.isArray(sessionIds) || sessionIds.length < 1 || sessionIds.length > SESSION_PAGE_SIZE)
    return null
  if (!sessionIds.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 200))
    return null
  if (new Set(sessionIds).size !== sessionIds.length) return null
  const g = listChange(tags)
  const k = listChange(taskTypes)
  const t = task === null ? null : name(task, LABEL_LIMITS.name)
  const p = project === null ? null : name(project, LABEL_LIMITS.name)
  if (g === null || k === null) return null
  if ((task !== null && t === null) || (project !== null && p === null)) return null
  const names = g.add.length + g.remove.length + k.add.length + k.remove.length
  if (names === 0 && t === null && p === null) return null
  return { sessionIds: sessionIds as string[], tags: g, taskTypes: k, task: t, project: p }
}

type Names = Record<LabelKind, Map<number, string>>

function allNames(db: Database.Database): Names {
  const of = (kind: LabelKind): Map<number, string> => {
    const { table } = KIND_TABLES[kind]
    const rows = db.prepare(`SELECT ${ID_OF[table]} AS id, name FROM ${table}`).all() as {
      id: number
      name: string
    }[]
    return new Map(rows.map((r) => [r.id, r.name]))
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
  const getSession = db.prepare('SELECT cwd FROM sessions WHERE session_id = ?')
  const addRow = db.prepare(
    'INSERT OR IGNORE INTO session_labels (session_id, project_id) VALUES (?, ?)'
  )
  const touch = db.prepare('UPDATE session_labels SET updated_at = ? WHERE session_id = ?')

  const editLinks = (kind: 'tag' | 'taskType', sessionId: string, c: BulkNameChange): number => {
    const { table, link } = KIND_TABLES[kind]
    const id = ID_OF[table]
    const remove = db.prepare(
      `DELETE FROM ${link} WHERE session_id = ?
         AND ${id} IN (SELECT ${id} FROM ${table} WHERE name = ? COLLATE NOCASE)`
    )
    const add = db.prepare(`INSERT OR IGNORE INTO ${link} (session_id, ${id}) VALUES (?, ?)`)
    let changes = 0
    for (const n of c.remove) changes += remove.run(sessionId, n).changes
    let added = 0
    for (const n of c.add) added += add.run(sessionId, idFor(db, table, n)).changes
    const total = (
      db.prepare(`SELECT COUNT(*) AS n FROM ${link} WHERE session_id = ?`).get(sessionId) as {
        n: number
      }
    ).n
    if (added > 0 && total > LABEL_LIMITS.listItems) throw new Refused('too_many')
    return changes + added
  }

  const run = db.transaction((): BulkUpdateDone => {
    const before = allNames(db)
    let sessions = 0
    for (const id of e.sessionIds) {
      const s = getSession.get(id) as { cwd: string | null } | undefined
      if (!s) throw new Refused('not_found')
      let changes = editLinks('tag', id, e.tags) + editLinks('taskType', id, e.taskTypes)
      const sets = e.task !== null || e.project !== null
      // A session imported moments ago has no labels row yet. An unknown folder is left for the
      // sync to resolve unless a value has to be stored now (see ensureDefaultLabels).
      if (sets || (changes > 0 && s.cwd !== null)) {
        const has = db.prepare('SELECT 1 FROM session_labels WHERE session_id = ?').get(id)
        if (!has) addRow.run(id, idFor(db, 'projects', e.project ?? projectName(s.cwd)))
        if (!has && e.project !== null) changes++
      }
      if (e.project !== null) {
        const projectId = idFor(db, 'projects', e.project)
        changes += db
          .prepare(
            'UPDATE session_labels SET project_id = ? WHERE session_id = ? AND project_id <> ?'
          )
          .run(projectId, id, projectId).changes
      }
      if (e.task !== null) {
        const taskId = idFor(db, 'tasks', e.task)
        changes += db
          .prepare(
            'UPDATE session_labels SET task_id = ? WHERE session_id = ? AND task_id IS NOT ?'
          )
          .run(taskId, id, taskId).changes
      }
      if (changes > 0) {
        sessions++
        touch.run(now, id)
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
