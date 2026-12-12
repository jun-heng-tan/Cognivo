// Settings → Labels: list, add, rename and delete label names (spec §5.1). Pure: takes a better-sqlite3 connection.
// Names match ignoring case. Each change is one transaction; names are never merged.
import type Database from 'better-sqlite3'
import {
  labelAddSchema,
  labelDeleteSchema,
  labelRenameSchema
} from '@shared/contract/labels.schema'
import type {
  LabelAdd,
  LabelAddResult,
  LabelDelete,
  LabelDeleteResult,
  LabelKind,
  LabelRename,
  LabelRenameResult,
  LabelSummary
} from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { nameOptions } from './detail'
import {
  deleteNameRow,
  insertKeptName,
  nameUsageByName,
  renameNameRow,
  type NameTable,
  type NameUsage as Hit
} from '@main/store/repositories/labels'
import { inTransaction } from '@main/store/transaction'

/** The name table of each kind. */
export const KIND_TABLES: Record<LabelKind, { table: NameTable }> = {
  project: { table: 'projects' },
  taskType: { table: 'task_types' },
  task: { table: 'tasks' },
  tag: { table: 'tags' }
}

type Outcome<R extends { ok: boolean }> = Exclude<R, { ok: false; error: 'no_consent' | 'busy' }>

export function listLabels(db: Database.Database): LabelSummary {
  const of = (kind: LabelKind): LabelSummary[LabelKind] => {
    const { table } = KIND_TABLES[kind]
    return nameOptions(db, table)
  }
  return { project: of('project'), taskType: of('taskType'), task: of('task'), tag: of('tag') }
}

const find = (db: Database.Database, kind: LabelKind, label: string): Hit | undefined =>
  nameUsageByName(db, KIND_TABLES[kind].table, label)

/** Returns the validated request, or null for anything else. */
export const parseLabelAdd = (input: unknown): LabelAdd | null => parseInput(labelAddSchema, input)

export const parseLabelRename = (input: unknown): LabelRename | null =>
  parseInput(labelRenameSchema, input)

export const parseLabelDelete = (input: unknown): LabelDelete | null =>
  parseInput(labelDeleteSchema, input)

/** Creates a name no session uses yet. It is kept until the user deletes it (plan D15). */
export function addLabel(db: Database.Database, a: LabelAdd): Outcome<LabelAddResult> {
  return inTransaction(db, (): Outcome<LabelAddResult> => {
    if (find(db, a.kind, a.name)) return { ok: false, error: 'exists' }
    insertKeptName(db, KIND_TABLES[a.kind].table, a.name)
    return { ok: true, name: a.name }
  })
}

/** Renames for every session using the name. Changing only the case of a name is allowed. */
export function renameLabel(db: Database.Database, r: LabelRename): Outcome<LabelRenameResult> {
  return inTransaction(db, (): Outcome<LabelRenameResult> => {
    const hit = find(db, r.kind, r.from)
    if (!hit) return { ok: false, error: 'not_found' }
    const other = find(db, r.kind, r.to)
    if (other && other.id !== hit.id) return { ok: false, error: 'exists' }
    const { table } = KIND_TABLES[r.kind]
    renameNameRow(db, table, hit.id, r.to)
    return { ok: true, name: r.to, sessions: hit.sessions }
  })
}

/** Deletes a name; the foreign keys take it off its sessions. A project in use is refused. */
export function deleteLabel(db: Database.Database, d: LabelDelete): Outcome<LabelDeleteResult> {
  return inTransaction(db, (): Outcome<LabelDeleteResult> => {
    const hit = find(db, d.kind, d.name)
    if (!hit) return { ok: false, error: 'not_found' }
    if (d.kind === 'project' && hit.sessions > 0)
      return { ok: false, error: 'in_use', sessions: hit.sessions }
    if (hit.sessions !== d.sessions) return { ok: false, error: 'changed', sessions: hit.sessions }
    const { table } = KIND_TABLES[d.kind]
    deleteNameRow(db, table, hit.id)
    return { ok: true, sessions: hit.sessions }
  })
}
