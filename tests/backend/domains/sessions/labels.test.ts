import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ensureDefaultLabels,
  parseLabelUpdate,
  pruneUnusedLabels,
  syncLabels,
  updateSessionLabels
} from '../../../../src/main/domains/sessions/labels'
import type { LabelUpdate } from '../../../../src/shared/ipc-contract'
import { openStore } from '../../../../src/main/store/connection'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-labels-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function session(id: string, cwd: string | null = '/home/u/payments-api', path = 'p'): void {
  db.prepare('INSERT INTO sessions (session_id, cwd, source_path) VALUES (?, ?, ?)').run(
    id,
    cwd,
    path
  )
}
function file(path: string, size: number, read: number): void {
  db.prepare(
    `INSERT INTO source_files (path, kind, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
     VALUES (?, 'session', ?, 1, ?, 'ok', 0, 't')`
  ).run(path, size, read)
}
const projectOf = (id: string): string | undefined =>
  (
    db
      .prepare(
        'SELECT p.name FROM session_labels l JOIN projects p USING (project_id) WHERE session_id = ?'
      )
      .get(id) as { name: string } | undefined
  )?.name
const namesIn = (table: string): string[] =>
  (db.prepare(`SELECT name FROM ${table} ORDER BY name`).all() as { name: string }[]).map(
    (r) => r.name
  )
const count = (table: string): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

const U: LabelUpdate = {
  sessionId: 'a',
  title: null,
  project: 'payments-api',
  task: null,
  taskTypes: [],
  tags: [],
  rating: null,
  note: null
}

describe('ensureDefaultLabels', () => {
  it('gives each session the project named after its folder', () => {
    session('a', '/home/u/payments-api')
    session('b', 'C:\\code\\docs-site\\')
    session('c', null)
    expect(ensureDefaultLabels(db)).toBe(3)
    expect([projectOf('a'), projectOf('b'), projectOf('c')]).toEqual([
      'payments-api',
      'docs-site',
      'Unknown'
    ])
  })

  it('shares one project between folders with the same last segment, ignoring case', () => {
    session('a', '/home/u/api')
    session('b', '/work/API')
    ensureDefaultLabels(db)
    expect(count('projects')).toBe(1)
    expect(projectOf('b')).toBe('api')
  })

  it('never changes an existing row', () => {
    session('a')
    ensureDefaultLabels(db)
    updateSessionLabels(db, { ...U, project: 'client-x', rating: 4 })
    expect(ensureDefaultLabels(db)).toBe(0)
    expect(projectOf('a')).toBe('client-x')
  })

  it('recreates the folder project for a new session after the old one was renamed (D1)', () => {
    session('a')
    ensureDefaultLabels(db)
    updateSessionLabels(db, { ...U, project: 'renamed' })
    session('b')
    ensureDefaultLabels(db)
    expect(projectOf('a')).toBe('renamed')
    expect(projectOf('b')).toBe('payments-api')
  })

  it('waits for the folder while a file with no cwd is only partly read', () => {
    file('/partial', 100, 40)
    session('a', null, '/partial')
    expect(ensureDefaultLabels(db)).toBe(0)
    db.prepare("UPDATE source_files SET bytes_read = 100 WHERE path = '/partial'").run()
    expect(ensureDefaultLabels(db)).toBe(1)
    expect(projectOf('a')).toBe('Unknown')
  })
})

describe('parseLabelUpdate', () => {
  it('normalizes whitespace, empties and duplicates', () => {
    expect(
      parseLabelUpdate({
        ...U,
        title: '  Fix   login ',
        project: ' client  x ',
        task: '   ',
        taskTypes: ['Bug fix', 'bug  FIX', 'Docs'],
        tags: [' auth '],
        note: '  '
      })
    ).toEqual({
      ...U,
      title: 'Fix login',
      project: 'client x',
      task: null,
      taskTypes: ['Bug fix', 'Docs'],
      tags: ['auth'],
      note: null
    })
  })

  it('turns an empty title into null so Claude’s title applies', () => {
    expect(parseLabelUpdate({ ...U, title: ' ' })?.title).toBeNull()
  })

  it.each([
    ['not an object', null],
    ['missing session id', { ...U, sessionId: '' }],
    ['empty project', { ...U, project: '  ' }],
    ['long project', { ...U, project: 'p'.repeat(121) }],
    ['long title', { ...U, title: 't'.repeat(201) }],
    ['long task', { ...U, task: 't'.repeat(121) }],
    ['long note', { ...U, note: 'n'.repeat(1001) }],
    ['too many tags', { ...U, tags: Array.from({ length: 51 }, (_, i) => `t${i}`) }],
    ['empty tag', { ...U, tags: [''] }],
    ['non-string task type', { ...U, taskTypes: [1] }],
    ['rating 0', { ...U, rating: 0 }],
    ['rating 6', { ...U, rating: 6 }],
    ['fractional rating', { ...U, rating: 2.5 }],
    ['title not a string', { ...U, title: 3 }],
    ['note not a string', { ...U, note: [] }]
  ])('rejects %s', (_label, input) => {
    expect(parseLabelUpdate(input)).toBeNull()
  })
})

describe('updateSessionLabels', () => {
  beforeEach(() => {
    session('a')
    session('b')
    ensureDefaultLabels(db)
  })

  it('saves every field and creates missing names', () => {
    expect(
      updateSessionLabels(
        db,
        {
          ...U,
          title: 'Fix login',
          project: 'client-x',
          task: 'JIRA-1',
          taskTypes: ['Bug fix'],
          tags: ['auth', 'urgent'],
          rating: 4,
          note: 'Went well'
        },
        '2026-11-23T10:00:00.000Z'
      )
    ).toBe('ok')
    expect(
      db
        .prepare(
          'SELECT title_override, rating, rating_note, updated_at FROM session_labels WHERE session_id = ?'
        )
        .get('a')
    ).toEqual({
      title_override: 'Fix login',
      rating: 4,
      rating_note: 'Went well',
      updated_at: '2026-11-23T10:00:00.000Z'
    })
    expect(projectOf('a')).toBe('client-x')
    expect(namesIn('tasks')).toEqual(['JIRA-1'])
    expect(namesIn('task_types')).toEqual(['Bug fix'])
    expect(namesIn('tags')).toEqual(['auth', 'urgent'])
  })

  it('reuses an existing name ignoring case and keeps its spelling', () => {
    updateSessionLabels(db, { ...U, sessionId: 'b', tags: ['Auth'] })
    updateSessionLabels(db, { ...U, project: 'PAYMENTS-API', tags: ['auth'] })
    expect(namesIn('tags')).toEqual(['Auth'])
    expect(namesIn('projects')).toEqual(['payments-api'])
  })

  it('replaces tags and task types and prunes names no session uses', () => {
    updateSessionLabels(db, { ...U, tags: ['x', 'y'], taskTypes: ['Docs'], task: 'T-1' })
    updateSessionLabels(db, { ...U, project: 'other', tags: ['y'] })
    expect(namesIn('tags')).toEqual(['y'])
    expect(namesIn('task_types')).toEqual([])
    expect(namesIn('tasks')).toEqual([])
    expect(namesIn('projects')).toEqual(['other', 'payments-api']) // b still uses payments-api
  })

  it('returns not_found for an unknown session and writes nothing', () => {
    expect(updateSessionLabels(db, { ...U, sessionId: 'nope', tags: ['ghost'] })).toBe('not_found')
    expect(count('tags')).toBe(0)
  })

  it('is all-or-nothing: a failure part way leaves the labels and names unchanged', () => {
    updateSessionLabels(db, { ...U, tags: ['keep'], rating: 2 })
    // Make the task-type insert fail after the project, task and tags were written.
    db.exec(`CREATE TRIGGER fail_types BEFORE INSERT ON task_types
             BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    expect(() =>
      updateSessionLabels(db, {
        ...U,
        project: 'new-project',
        task: 'NEW-1',
        tags: ['new-tag'],
        taskTypes: ['New type'],
        rating: 5
      })
    ).toThrow('boom')
    expect(projectOf('a')).toBe('payments-api')
    expect(namesIn('projects')).toEqual(['payments-api'])
    expect(namesIn('tasks')).toEqual([])
    expect(namesIn('tags')).toEqual(['keep'])
    expect(db.prepare("SELECT rating FROM session_labels WHERE session_id = 'a'").get()).toEqual({
      rating: 2
    })
  })

  it('clears the title override, task and rating with null', () => {
    updateSessionLabels(db, { ...U, title: 'T', task: 'X', rating: 3 })
    updateSessionLabels(db, U)
    expect(
      db
        .prepare(
          "SELECT title_override, task_id, rating FROM session_labels WHERE session_id = 'a'"
        )
        .get()
    ).toEqual({ title_override: null, task_id: null, rating: null })
  })
})

describe('pruneUnusedLabels', () => {
  it('removes unused projects, tasks, tags and task types and keeps used ones', () => {
    session('a')
    ensureDefaultLabels(db)
    db.exec(`INSERT INTO projects (name) VALUES ('orphan');
      INSERT INTO tasks (name) VALUES ('orphan');
      INSERT INTO tags (name) VALUES ('orphan');
      INSERT INTO task_types (name) VALUES ('orphan');`)
    expect(pruneUnusedLabels(db)).toBe(4)
    expect(namesIn('projects')).toEqual(['payments-api'])
  })

  it('never removes a name added in Labels (kept = 1)', () => {
    for (const t of ['projects', 'tasks', 'tags', 'task_types']) {
      db.prepare(`INSERT INTO ${t} (name, kept) VALUES ('mine', 1), ('typed', 0)`).run()
    }
    expect(pruneUnusedLabels(db)).toBe(4)
    for (const t of ['projects', 'tasks', 'tags', 'task_types'])
      expect(namesIn(t)).toEqual(['mine'])
  })

  it('keeps an added name after it was used and taken off again', () => {
    session('a')
    db.prepare("INSERT INTO tags (name, kept) VALUES ('mine', 1)").run()
    updateSessionLabels(db, { ...U, tags: ['MINE', 'typed'] })
    updateSessionLabels(db, { ...U, tags: [] })
    expect(namesIn('tags')).toEqual(['mine'])
  })

  it('removes the names of a deleted session through syncLabels', () => {
    session('a')
    ensureDefaultLabels(db)
    updateSessionLabels(db, { ...U, tags: ['t'], taskTypes: ['k'], task: 'j' })
    db.exec("DELETE FROM sessions WHERE session_id = 'a'")
    expect(syncLabels(db)).toEqual({ created: 0, pruned: 4 })
    for (const t of ['projects', 'tasks', 'tags', 'task_types']) expect(count(t)).toBe(0)
  })
})
