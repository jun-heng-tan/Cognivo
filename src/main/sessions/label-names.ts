// Settings → Labels: list, add, rename and delete label names (spec §5.1). Pure: takes a better-sqlite3 connection.
// Names match ignoring case. Each change is one transaction; names are never merged.
import type Database from 'better-sqlite3'
import type {
  LabelAdd,
  LabelAddResult,
  LabelDelete,
  LabelDeleteResult,
  LabelKind,
  LabelRename,
  LabelRenameResult,
  LabelSummary
} from '../../shared/ipc-contract'
import { LABEL_KINDS, LABEL_LIMITS } from '../../shared/ipc-contract'
import { nameOptions } from './detail'
import { ID_OF, name, type NameTable } from './labels'

/** The table of each kind and the table that links its names to sessions. */
export const KIND_TABLES: Record<LabelKind, { table: NameTable; link: string }> = {
  project: { table: 'projects', link: 'session_labels' },
  taskType: { table: 'task_types', link: 'session_task_types' },
  task: { table: 'tasks', link: 'session_labels' },
  tag: { table: 'tags', link: 'session_tags' }
}

type Outcome<R extends { ok: boolean }> = Exclude<R, { ok: false; error: 'no_consent' | 'busy' }>

interface Hit {
  id: number
  sessions: number
}

export function listLabels(db: Database.Database): LabelSummary {
  const of = (kind: LabelKind): LabelSummary[LabelKind] => {
    const { table, link } = KIND_TABLES[kind]
    return nameOptions(db, table, ID_OF[table], link)
  }
  return { project: of('project'), taskType: of('taskType'), task: of('task'), tag: of('tag') }
}

function find(db: Database.Database, kind: LabelKind, label: string): Hit | undefined {
  const { table, link } = KIND_TABLES[kind]
  const id = ID_OF[table]
  return db
    .prepare(
      `SELECT t.${id} AS id, (SELECT COUNT(*) FROM ${link} x WHERE x.${id} = t.${id}) AS sessions
       FROM ${table} t WHERE t.name = ? COLLATE NOCASE`
    )
    .get(label) as Hit | undefined
}

const record = (input: unknown): Record<string, unknown> | null =>
  typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : null

const kindOf = (v: unknown): LabelKind | null =>
  (LABEL_KINDS as readonly unknown[]).includes(v) ? (v as LabelKind) : null

/** Returns the validated request, or null for anything else. */
export function parseLabelAdd(input: unknown): LabelAdd | null {
  const r = record(input)
  const kind = kindOf(r?.kind)
  const n = name(r?.name, LABEL_LIMITS.name)
  return kind && n ? { kind, name: n } : null
}

export function parseLabelRename(input: unknown): LabelRename | null {
  const r = record(input)
  const kind = kindOf(r?.kind)
  const from = existing(r?.from)
  const to = name(r?.to, LABEL_LIMITS.name)
  return kind && from && to ? { kind, from, to } : null
}

export function parseLabelDelete(input: unknown): LabelDelete | null {
  const r = record(input)
  const kind = kindOf(r?.kind)
  const n = existing(r?.name)
  const sessions = r?.sessions
  if (!kind || !n || typeof sessions !== 'number') return null
  return Number.isSafeInteger(sessions) && sessions >= 0 ? { kind, name: n, sessions } : null
}

/** A stored name, exactly as listed: a folder-named project can be long or hold runs of spaces. */
function existing(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= 1000 ? v : null
}

/** Creates a name no session uses yet. It is kept until the user deletes it (plan D15). */
export function addLabel(db: Database.Database, a: LabelAdd): Outcome<LabelAddResult> {
  return db.transaction((): Outcome<LabelAddResult> => {
    if (find(db, a.kind, a.name)) return { ok: false, error: 'exists' }
    db.prepare(`INSERT INTO ${KIND_TABLES[a.kind].table} (name, kept) VALUES (?, 1)`).run(a.name)
    return { ok: true, name: a.name }
  })()
}

/** Renames for every session using the name. Changing only the case of a name is allowed. */
export function renameLabel(db: Database.Database, r: LabelRename): Outcome<LabelRenameResult> {
  return db.transaction((): Outcome<LabelRenameResult> => {
    const hit = find(db, r.kind, r.from)
    if (!hit) return { ok: false, error: 'not_found' }
    const other = find(db, r.kind, r.to)
    if (other && other.id !== hit.id) return { ok: false, error: 'exists' }
    const { table } = KIND_TABLES[r.kind]
    db.prepare(`UPDATE ${table} SET name = ? WHERE ${ID_OF[table]} = ?`).run(r.to, hit.id)
    return { ok: true, name: r.to, sessions: hit.sessions }
  })()
}

/** Deletes a name; the foreign keys take it off its sessions. A project in use is refused. */
export function deleteLabel(db: Database.Database, d: LabelDelete): Outcome<LabelDeleteResult> {
  return db.transaction((): Outcome<LabelDeleteResult> => {
    const hit = find(db, d.kind, d.name)
    if (!hit) return { ok: false, error: 'not_found' }
    if (d.kind === 'project' && hit.sessions > 0)
      return { ok: false, error: 'in_use', sessions: hit.sessions }
    if (hit.sessions !== d.sessions) return { ok: false, error: 'changed', sessions: hit.sessions }
    const { table } = KIND_TABLES[d.kind]
    db.prepare(`DELETE FROM ${table} WHERE ${ID_OF[table]} = ?`).run(hit.id)
    return { ok: true, sessions: hit.sessions }
  })()
}
