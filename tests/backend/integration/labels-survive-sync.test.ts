// A sync never changes user data (spec §4, §11.2): import, label, append to the file (with a new
// ai-title), import again, and the labels are unchanged with the user's title still winning.
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { importHistory } from '../../../src/main/domains/importer'
import { openStore } from '../../../src/main/store/connection'
import { syncLabels, updateSessionLabels } from '../../../src/main/domains/sessions/labels'
import { addLabel, listLabels } from '../../../src/main/domains/sessions/label-names'
import { getSessionDetail } from '../../../src/main/domains/sessions/detail'
import { listSessions } from '../../../src/main/domains/sessions/queries'

const FIX = join(__dirname, '..', '..', 'fixtures')
const SESSION = 'sess-0001'

let dir: string
let root: string
let file: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-labels-sync-'))
  root = join(dir, 'projects')
  const proj = join(root, '-home-test-project')
  mkdirSync(proj, { recursive: true })
  file = join(proj, `${SESSION}.jsonl`)
  copyFileSync(join(FIX, 'sample-session-2.1.308.jsonl'), file)
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const sync = (): void => {
  importHistory(db, { retentionDays: null, sources: [root] })
  syncLabels(db)
}

it('keeps every user field across a later sync and a new ai-title', () => {
  sync()
  expect(getSessionDetail(db, SESSION)!.labels.project).toBe('project')

  const labels = {
    title: 'My title',
    project: 'client-x',
    task: 'JIRA-1',
    taskTypes: ['Bug fix'],
    tags: ['auth'],
    rating: 4,
    note: 'Went well'
  }
  expect(updateSessionLabels(db, { sessionId: SESSION, ...labels })).toBe('ok')

  appendFileSync(
    file,
    JSON.stringify({ type: 'ai-title', sessionId: SESSION, aiTitle: 'A newer title' }) + '\n'
  )
  sync()

  const d = getSessionDetail(db, SESSION)!
  expect(d.importedTitle).toBe('A newer title')
  expect(d.labels).toEqual(labels)
  const card = listSessions(db, {
    page: 1,
    sort: 'start',
    search: '',
    projects: [],
    models: [],
    taskTypes: [],
    tasks: [],
    tags: [],
    rating: null,
    from: null,
    to: null
  }).items[0]!
  expect(card).toMatchObject({ title: 'My title', project: 'client-x' })
})

it('keeps a name added in Labels across syncs while no session uses it', () => {
  addLabel(db, { kind: 'tag', name: 'release-q1' })
  sync()
  sync()
  expect(listLabels(db).tag).toEqual([{ name: 'release-q1', sessions: 0 }])
})
