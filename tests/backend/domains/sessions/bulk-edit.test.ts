import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bulkUpdateLabels, parseBulkEdit } from '../../../../src/main/domains/sessions/bulk-edit'
import { getSessionDetail } from '../../../../src/main/domains/sessions/detail'
import { addLabel, listLabels } from '../../../../src/main/domains/sessions/label-names'
import { updateSessionLabels } from '../../../../src/main/domains/sessions/labels'
import { handleSessionsBulkUpdate } from '../../../../src/main/ipc/sessions'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import type { BulkEdit, ConsentState, LabelUpdate } from '../../../../src/shared/ipc-contract'
import { openStore } from '../../../../src/main/store/connection'

const NOW = '2026-11-25T10:00:00.000Z'
const OLD = '2026-11-01T10:00:00.000Z'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-bulk-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function session(id: string, cwd: string | null = '/h/api'): void {
  db.prepare("INSERT INTO sessions (session_id, cwd, source_path) VALUES (?, ?, 'p')").run(id, cwd)
}
function labelled(id: string, over: Partial<LabelUpdate> = {}): void {
  session(id)
  updateSessionLabels(
    db,
    {
      sessionId: id,
      title: 'T',
      project: 'api',
      task: null,
      taskTypes: [],
      tags: ['auth'],
      rating: 4,
      note: 'n',
      ...over
    },
    OLD
  )
}
const edit = (over: Partial<BulkEdit> = {}): BulkEdit => ({
  sessionIds: ['a', 'b'],
  tags: { add: [], remove: [] },
  taskTypes: { add: [], remove: [] },
  task: null,
  project: null,
  ...over
})
const labels = (id: string) => getSessionDetail(db, id)!.labels
const updatedAt = (id: string) => getSessionDetail(db, id)!.labelsUpdatedAt
const dump = (): unknown =>
  [
    'projects',
    'tasks',
    'tags',
    'task_types',
    'session_labels',
    'session_tags',
    'session_task_types'
  ].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all())

describe('bulkUpdateLabels', () => {
  it('adds without replacing, removes only the named ones, and never touches title, rating or note', () => {
    labelled('a', { tags: ['auth', 'docs'], taskTypes: ['Research'] })
    labelled('b', { tags: ['perf'] })
    const r = bulkUpdateLabels(
      db,
      edit({
        tags: { add: ['new'], remove: ['docs'] },
        taskTypes: { add: ['Bug fix'], remove: [] }
      }),
      NOW
    )
    expect(r).toEqual({
      sessions: 2,
      created: [
        { kind: 'taskType', name: 'Bug fix' },
        { kind: 'tag', name: 'new' }
      ],
      pruned: [{ kind: 'tag', name: 'docs' }]
    })
    expect(labels('a')).toMatchObject({
      title: 'T',
      rating: 4,
      note: 'n',
      tags: ['auth', 'new'],
      taskTypes: ['Bug fix', 'Research']
    })
    expect(labels('b').tags).toEqual(['new', 'perf'])
  })

  it('sets the task and project on every session, creating them, and prunes the old ones', () => {
    labelled('a', { task: 'JIRA-1' })
    labelled('b')
    const r = bulkUpdateLabels(db, edit({ task: 'JIRA-2', project: 'web' }), NOW)
    expect(r).toMatchObject({
      sessions: 2,
      pruned: [
        { kind: 'project', name: 'api' },
        { kind: 'task', name: 'JIRA-1' }
      ]
    })
    for (const id of ['a', 'b'])
      expect(labels(id)).toMatchObject({ task: 'JIRA-2', project: 'web' })
  })

  it('reuses names ignoring case, and a removal never creates a name', () => {
    labelled('a')
    labelled('b')
    const r = bulkUpdateLabels(
      db,
      edit({ tags: { add: ['AUTH'], remove: ['nowhere'] }, project: 'API' }),
      NOW
    )
    expect(r).toEqual({ sessions: 0, created: [], pruned: [] })
    expect(listLabels(db).tag).toEqual([{ name: 'auth', sessions: 2 }])
  })

  it('marks only the sessions that changed as updated', () => {
    labelled('a')
    labelled('b', { tags: ['auth', 'docs'] })
    expect(bulkUpdateLabels(db, edit({ tags: { add: ['docs'], remove: [] } }), NOW)).toMatchObject({
      sessions: 1
    })
    expect(updatedAt('a')).toBe(NOW)
    expect(updatedAt('b')).toBe(OLD)
  })

  it('keeps a name added in Labels when its last session loses it', () => {
    addLabel(db, { kind: 'tag', name: 'mine' })
    labelled('a', { tags: ['mine'] })
    labelled('b', { tags: [] })
    expect(bulkUpdateLabels(db, edit({ tags: { add: [], remove: ['mine'] } }), NOW)).toMatchObject({
      sessions: 1,
      pruned: []
    })
    expect(listLabels(db).tag).toEqual([{ name: 'mine', sessions: 0 }])
  })

  it('leaves sessions that are not selected alone', () => {
    labelled('a')
    labelled('b')
    labelled('c')
    const before = labels('c')
    bulkUpdateLabels(db, edit({ project: 'web', tags: { add: ['x'], remove: ['auth'] } }), NOW)
    expect(labels('c')).toEqual(before)
  })

  it('gives a session without labels yet its folder’s project, or the one being set', () => {
    session('a', '/h/folder')
    session('b', null)
    bulkUpdateLabels(db, edit({ sessionIds: ['a'], task: 'JIRA-1' }), NOW)
    expect(labels('a')).toMatchObject({ project: 'folder', task: 'JIRA-1' })
    bulkUpdateLabels(db, edit({ sessionIds: ['b'], project: 'web' }), NOW)
    expect(labels('b').project).toBe('web')
    expect(updatedAt('b')).toBe(NOW)
  })

  it('does not pin a session whose folder is still unknown when only its tags change', () => {
    session('a', null)
    bulkUpdateLabels(db, edit({ sessionIds: ['a'], tags: { add: ['x'], remove: [] } }), NOW)
    expect(db.prepare('SELECT COUNT(*) AS n FROM session_labels').get()).toEqual({ n: 0 })
    expect(listLabels(db).tag).toEqual([{ name: 'x', sessions: 1 }])
  })

  it('changes nothing when one session is missing', () => {
    labelled('a')
    const before = dump()
    expect(bulkUpdateLabels(db, edit({ project: 'web', task: 'T1' }), NOW)).toBe('not_found')
    expect(dump()).toEqual(before)
  })

  it('changes nothing when a session would pass 50 tags, and allows exactly 50', () => {
    const many = Array.from({ length: 49 }, (_, i) => `t${i}`)
    labelled('a', { tags: [] })
    labelled('b', { tags: many })
    const before = dump()
    expect(bulkUpdateLabels(db, edit({ tags: { add: ['x', 'y'], remove: [] } }), NOW)).toBe(
      'too_many'
    )
    expect(dump()).toEqual(before)
    expect(
      bulkUpdateLabels(db, edit({ tags: { add: ['x', 'y'], remove: ['t0'] } }), NOW)
    ).toMatchObject({ sessions: 2 })
    expect(labels('b').tags).toHaveLength(50)
  })

  it('is all-or-nothing: a failure on the last session rolls back the others and new names', () => {
    labelled('a')
    labelled('b')
    db.exec(`CREATE TEMP TRIGGER boom BEFORE UPDATE ON session_labels WHEN NEW.session_id = 'b'
             BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    const before = dump()
    expect(() =>
      bulkUpdateLabels(db, edit({ project: 'web', tags: { add: ['x'], remove: [] } }), NOW)
    ).toThrow('boom')
    expect(dump()).toEqual(before)
  })
})

describe('parseBulkEdit', () => {
  it('normalizes names and drops duplicates', () => {
    expect(
      parseBulkEdit(edit({ tags: { add: [' a  b ', 'A B'], remove: ['c'] }, task: ' J ' }))
    ).toEqual(edit({ tags: { add: ['a b'], remove: ['c'] }, task: 'J' }))
  })

  it.each([
    ['nothing to change', edit()],
    ['no sessions', edit({ sessionIds: [], task: 'x' })],
    [
      'more than a page',
      edit({ sessionIds: Array.from({ length: 11 }, (_, i) => `${i}`), task: 'x' })
    ],
    ['a repeated session', edit({ sessionIds: ['a', 'a'], task: 'x' })],
    ['an empty task', edit({ task: ' ' })],
    ['an empty project', edit({ project: '' })],
    ['a long name', edit({ project: 'x'.repeat(121) })],
    ['a name both added and removed', edit({ tags: { add: ['a'], remove: ['A'] } })],
    ['a missing list', { ...edit({ task: 'x' }), tags: undefined }],
    ['not an object', 'x'],
    ['null', null]
  ])('refuses %s', (_, input) => {
    expect(parseBulkEdit(input)).toBeNull()
  })
})

describe('handleSessionsBulkUpdate', () => {
  const withStatus = (status: ConsentState['status']): SettingsStore =>
    ({ getConsentState: () => ({ status }) }) as unknown as SettingsStore

  it('refuses without consent, throws on invalid input, and reports typed failures', () => {
    expect(handleSessionsBulkUpdate(edit({ task: 'x' }), db, withStatus('revoked'))).toEqual({
      ok: false,
      error: 'no_consent'
    })
    const s = withStatus('granted')
    expect(() => handleSessionsBulkUpdate({}, db, s)).toThrow('Invalid bulk edit')
    expect(handleSessionsBulkUpdate(edit({ task: 'x' }), db, s)).toEqual({
      ok: false,
      error: 'not_found'
    })
  })

  it('returns busy when the database stays locked', () => {
    labelled('a')
    labelled('b')
    const other = openStore(join(dir, 't.db'))
    db.pragma('busy_timeout = 0')
    other.exec('BEGIN IMMEDIATE')
    try {
      expect(handleSessionsBulkUpdate(edit({ task: 'x' }), db, withStatus('granted'))).toEqual({
        ok: false,
        error: 'busy'
      })
    } finally {
      other.exec('ROLLBACK')
      other.close()
    }
  })
})
