import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import { getStoredDataSummary } from '../../../../src/main/store/repositories/stored-data-summary'
import {
  ensureDefaultLabels,
  updateSessionLabels
} from '../../../../src/main/domains/sessions/labels'

let dir: string
let path: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-summary-'))
  path = join(dir, 'cognivo.db')
  db = openStore(path)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function session(id: string, started: string | null, ended: string | null) {
  db.prepare(
    `INSERT INTO sessions (session_id, started_at, ended_at, source_path)
     VALUES (?, ?, ?, 'p')`
  ).run(id, started, ended)
}
function message(id: string, sessionId: string) {
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')`
  ).run(id, sessionId)
}

describe('getStoredDataSummary', () => {
  it('returns zeros and nulls for an empty database', () => {
    const s = getStoredDataSummary(db, path)
    expect(s).toMatchObject({
      sessions: 0,
      messages: 0,
      labelledSessions: 0,
      sessionsWithUnpricedUsage: 0,
      sessionsWithoutActivityTime: 0,
      oldestActivity: null,
      newestActivity: null
    })
    expect(s.dbSizeBytes).toBeGreaterThan(0)
  })

  it('counts sessions, messages, oldest and newest activity', () => {
    session('a', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
    session('b', '2026-03-01T00:00:00.000Z', null)
    session('c', '2025-12-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z')
    message('m1', 'a')
    message('m2', 'a')
    message('m3', 'b')
    const s = getStoredDataSummary(db, path)
    expect(s.sessions).toBe(3)
    expect(s.messages).toBe(3)
    expect(s.oldestActivity).toBe('2026-01-02T00:00:00.000Z')
    expect(s.newestActivity).toBe('2026-03-01T00:00:00.000Z')
  })

  it('counts sessions with saved labels, not default projects from import', () => {
    session('a', null, null)
    session('b', null, null)
    ensureDefaultLabels(db)
    expect(getStoredDataSummary(db, path).labelledSessions).toBe(0)
    updateSessionLabels(db, {
      sessionId: 'a',
      title: null,
      project: 'client-x',
      task: null,
      taskTypes: [],
      tags: [],
      rating: null,
      note: null
    })
    expect(getStoredDataSummary(db, path).labelledSessions).toBe(1)
  })

  it('counts sessions with unpriced messages once each, not incomplete or fallback ones', () => {
    session('unpriced', '2026-01-01T00:00:00.000Z', null)
    session('incomplete', '2026-01-01T00:00:00.000Z', null)
    session('priced', '2026-01-01T00:00:00.000Z', null)
    session('empty', '2026-01-01T00:00:00.000Z', null)
    const status = db.prepare('UPDATE api_messages SET cost_status = ? WHERE message_id = ?')
    for (const [id, sid, st] of [
      ['u1', 'unpriced', 'unpriced'],
      ['u2', 'unpriced', 'unpriced'],
      ['i1', 'incomplete', 'incomplete'],
      ['p1', 'priced', 'priced'],
      ['p2', 'priced', 'fallback']
    ] as const) {
      message(id, sid)
      status.run(st, id)
    }
    expect(getStoredDataSummary(db, path).sessionsWithUnpricedUsage).toBe(1)
  })

  it('counts sessions with no activity time separately and ignores them for min/max', () => {
    session('none', null, null)
    session('t', '2026-01-01T00:00:00.000Z', null)
    const s = getStoredDataSummary(db, path)
    expect(s.sessionsWithoutActivityTime).toBe(1)
    expect(s.oldestActivity).toBe('2026-01-01T00:00:00.000Z')
    expect(s.newestActivity).toBe('2026-01-01T00:00:00.000Z')
  })

  it('sums db, wal and shm sizes and counts missing files as 0', () => {
    const p = join(dir, 'plain.db')
    expect(getStoredDataSummary(db, p).dbSizeBytes).toBe(0)
    writeFileSync(p, 'a'.repeat(10))
    writeFileSync(p + '-wal', 'b'.repeat(20))
    expect(getStoredDataSummary(db, p).dbSizeBytes).toBe(30)
    writeFileSync(p + '-shm', 'c'.repeat(5))
    expect(getStoredDataSummary(db, p).dbSizeBytes).toBe(35)
  })
})
