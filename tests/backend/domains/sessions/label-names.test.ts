import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  KIND_TABLES,
  addLabel,
  deleteLabel,
  listLabels,
  parseLabelAdd,
  parseLabelDelete,
  parseLabelRename,
  renameLabel
} from '../../../../src/main/domains/sessions/label-names'
import { updateSessionLabels } from '../../../../src/main/domains/sessions/labels'
import { LABEL_KINDS, type LabelUpdate } from '../../../../src/shared/ipc-contract'
import { openStore } from '../../../../src/main/store/connection'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-label-names-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A session that uses one name of every kind, plus an unshared tag. */
function labelled(id: string, over: Partial<LabelUpdate> = {}): void {
  db.prepare("INSERT INTO sessions (session_id, cwd, source_path) VALUES (?, '/h/api', 'p')").run(
    id
  )
  updateSessionLabels(db, {
    sessionId: id,
    title: null,
    project: 'api',
    task: 'JIRA-1',
    taskTypes: ['Bug fix'],
    tags: ['auth'],
    rating: 3,
    note: 'n',
    ...over
  })
}
const kept = (table: string, name: string): number | undefined =>
  (db.prepare(`SELECT kept FROM ${table} WHERE name = ?`).get(name) as { kept: number } | undefined)
    ?.kept
const dump = (): unknown =>
  ['projects', 'tasks', 'tags', 'task_types', 'session_labels', 'session_tags'].map((t) =>
    db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()
  )

describe('listLabels', () => {
  it('counts the sessions using each name, most used first, and 0 for an unused one', () => {
    labelled('a')
    labelled('b', { tags: ['auth', 'docs'], task: null })
    addLabel(db, { kind: 'tag', name: 'later' })
    expect(listLabels(db)).toEqual({
      project: [{ name: 'api', sessions: 2 }],
      taskType: [{ name: 'Bug fix', sessions: 2 }],
      task: [{ name: 'JIRA-1', sessions: 1 }],
      tag: [
        { name: 'auth', sessions: 2 },
        { name: 'docs', sessions: 1 },
        { name: 'later', sessions: 0 }
      ]
    })
  })
})

describe('addLabel', () => {
  it.each(LABEL_KINDS)('creates a kept %s', (kind) => {
    expect(addLabel(db, { kind, name: 'New one' })).toEqual({ ok: true, name: 'New one' })
    expect(kept(KIND_TABLES[kind].table, 'New one')).toBe(1)
  })

  it('refuses a name that exists ignoring case, even one that is not kept, and changes nothing', () => {
    labelled('a')
    const before = dump()
    expect(addLabel(db, { kind: 'tag', name: 'AUTH' })).toEqual({ ok: false, error: 'exists' })
    expect(dump()).toEqual(before)
  })

  it('allows the same name in another kind', () => {
    labelled('a')
    expect(addLabel(db, { kind: 'task', name: 'auth' }).ok).toBe(true)
  })
})

describe('renameLabel', () => {
  it.each([
    ['project', 'api'],
    ['taskType', 'Bug fix'],
    ['task', 'JIRA-1'],
    ['tag', 'auth']
  ] as const)('renames a %s on every session', (kind, from) => {
    labelled('a')
    labelled('b')
    expect(renameLabel(db, { kind, from, to: 'renamed' })).toEqual({
      ok: true,
      name: 'renamed',
      sessions: 2
    })
    expect(listLabels(db)[kind]).toEqual([{ name: 'renamed', sessions: 2 }])
  })

  it('refuses an existing name ignoring case (no merge) and changes nothing', () => {
    labelled('a', { tags: ['auth', 'docs'] })
    const before = dump()
    expect(renameLabel(db, { kind: 'tag', from: 'docs', to: 'Auth' })).toEqual({
      ok: false,
      error: 'exists'
    })
    expect(dump()).toEqual(before)
  })

  it('allows changing only the case of a name', () => {
    labelled('a')
    expect(renameLabel(db, { kind: 'tag', from: 'auth', to: 'Auth' }).ok).toBe(true)
    expect(listLabels(db).tag).toEqual([{ name: 'Auth', sessions: 1 }])
  })

  it('leaves kept as it was', () => {
    labelled('a')
    addLabel(db, { kind: 'tag', name: 'mine' })
    renameLabel(db, { kind: 'tag', from: 'mine', to: 'mine2' })
    renameLabel(db, { kind: 'tag', from: 'auth', to: 'auth2' })
    expect(kept('tags', 'mine2')).toBe(1)
    expect(kept('tags', 'auth2')).toBe(0)
  })

  it('returns not_found for an unknown name', () => {
    expect(renameLabel(db, { kind: 'tag', from: 'nope', to: 'x' })).toEqual({
      ok: false,
      error: 'not_found'
    })
  })
})

describe('deleteLabel', () => {
  it.each([
    ['taskType', 'Bug fix'],
    ['task', 'JIRA-1'],
    ['tag', 'auth']
  ] as const)('takes a %s off its sessions and keeps everything else', (kind, name) => {
    labelled('a')
    labelled('b')
    expect(deleteLabel(db, { kind, name, sessions: 2 })).toEqual({ ok: true, sessions: 2 })
    const left = listLabels(db)
    expect(left[kind]).toEqual([])
    expect(left.project).toEqual([{ name: 'api', sessions: 2 }])
    expect(db.prepare('SELECT rating, rating_note FROM session_labels').all()).toEqual([
      { rating: 3, rating_note: 'n' },
      { rating: 3, rating_note: 'n' }
    ])
  })

  it('refuses a project in use and deletes an unused one', () => {
    labelled('a')
    addLabel(db, { kind: 'project', name: 'empty' })
    expect(deleteLabel(db, { kind: 'project', name: 'api', sessions: 1 })).toEqual({
      ok: false,
      error: 'in_use',
      sessions: 1
    })
    expect(deleteLabel(db, { kind: 'project', name: 'empty', sessions: 0 }).ok).toBe(true)
    expect(listLabels(db).project).toEqual([{ name: 'api', sessions: 1 }])
  })

  it('deletes nothing when the count differs from the one confirmed', () => {
    labelled('a')
    labelled('b')
    const before = dump()
    expect(deleteLabel(db, { kind: 'tag', name: 'auth', sessions: 1 })).toEqual({
      ok: false,
      error: 'changed',
      sessions: 2
    })
    expect(dump()).toEqual(before)
  })

  it('is all-or-nothing: a failure while unlinking sessions leaves everything unchanged', () => {
    labelled('a')
    labelled('b')
    db.exec(`CREATE TEMP TRIGGER boom BEFORE DELETE ON session_tags WHEN OLD.session_id = 'b'
             BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    const before = dump()
    expect(() => deleteLabel(db, { kind: 'tag', name: 'auth', sessions: 2 })).toThrow('boom')
    expect(dump()).toEqual(before)
  })

  it('returns not_found for an unknown name', () => {
    expect(deleteLabel(db, { kind: 'tag', name: 'x', sessions: 0 })).toEqual({
      ok: false,
      error: 'not_found'
    })
  })
})

describe('parsing', () => {
  it('collapses whitespace in new names', () => {
    expect(parseLabelAdd({ kind: 'tag', name: '  a   b ' })).toEqual({ kind: 'tag', name: 'a b' })
    expect(parseLabelRename({ kind: 'tag', from: 'x  y', to: ' z ' })).toEqual({
      kind: 'tag',
      from: 'x  y',
      to: 'z'
    })
  })

  it.each([
    null,
    'x',
    {},
    { kind: 'projects', name: 'a' },
    { kind: 'toString', name: 'a' },
    { kind: 'tag', name: '  ' },
    { kind: 'tag', name: 3 },
    { kind: 'tag', name: 'x'.repeat(121) }
  ])('refuses an invalid add: %j', (input) => {
    expect(parseLabelAdd(input)).toBeNull()
  })

  it.each([null, { kind: 'tag', from: 'a', to: ' ' }, { kind: 'tag', from: '', to: 'b' }])(
    'refuses an invalid rename: %j',
    (input) => {
      expect(parseLabelRename(input)).toBeNull()
    }
  )

  it.each([
    { kind: 'tag', name: 'a' },
    { kind: 'tag', name: 'a', sessions: -1 },
    { kind: 'tag', name: 'a', sessions: 1.5 },
    { kind: 'tag', name: '', sessions: 0 }
  ])('refuses an invalid delete: %j', (input) => {
    expect(parseLabelDelete(input)).toBeNull()
  })
})
