import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import { deleteSessions } from '../../../../src/main/store/repositories/session-delete'
import {
  countExpiredSessions,
  expiredSessionIds,
  sessionExists
} from '../../../../src/main/store/repositories/sessions'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-sessions-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('sessionExists', () => {
  it('is true for a stored session and false otherwise', () => {
    db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES ('s1', 'p')`).run()
    expect(sessionExists(db, 's1')).toBe(true)
    expect(sessionExists(db, 'nope')).toBe(false)
  })
})

describe('expired sessions', () => {
  it('uses COALESCE(ended_at, started_at) and skips sessions with neither', () => {
    const add = db.prepare(
      `INSERT INTO sessions (session_id, source_path, started_at, ended_at) VALUES (?, 'p', ?, ?)`
    )
    add.run('ended-old', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
    add.run('started-old', '2026-01-01T00:00:00.000Z', null)
    add.run('ended-new', '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')
    add.run('none', null, null)
    const cutoff = '2026-03-01T00:00:00.000Z'
    expect(countExpiredSessions(db, cutoff)).toBe(2)
    expect(expiredSessionIds(db, cutoff).sort()).toEqual(['ended-old', 'started-old'])
  })
})

describe('deleteSessions across chunks', () => {
  it('deletes 1,201 sessions with their source files and cascaded children', () => {
    const ids = Array.from({ length: 1201 }, (_, i) => `s${i}`)
    const addS = db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')`)
    const addF = db.prepare(
      `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
       VALUES (?, 'session', ?, 1, 1, 1, 'ok', 0, '2026-01-01T00:00:00.000Z')`
    )
    const addM = db.prepare(
      `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')`
    )
    db.transaction(() => {
      for (const id of ids) {
        addS.run(id)
        addF.run(`/f/${id}`, id)
        addM.run(`m-${id}`, id)
      }
    })()
    expect(deleteSessions(db, ids)).toEqual({ sessionsDeleted: 1201, fileRowsDeleted: 1201 })
    const count = (t: string): number =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
    expect(count('sessions')).toBe(0)
    expect(count('source_files')).toBe(0)
    expect(count('api_messages')).toBe(0)
  })
})
