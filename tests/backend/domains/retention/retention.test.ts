import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyRetention, cutoffFor, previewRetention } from '../../../../src/main/domains/retention'
import { openStore } from '../../../../src/main/store/connection'
import {
  ensureDefaultLabels,
  updateSessionLabels
} from '../../../../src/main/domains/sessions/labels'

let dir: string
let db: Database.Database
const CUT = '2026-06-01T00:00:00.000Z'
const OLD = '2026-01-01T00:00:00.000Z'
const NEW = '2026-09-01T00:00:00.000Z'

const count = (t: string, where = '1=1'): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${where}`).get() as { n: number }).n

function addSession(id: string, started: string | null, ended: string | null): void {
  db.prepare(
    'INSERT INTO sessions (session_id, started_at, ended_at, source_path) VALUES (?, ?, ?, ?)'
  ).run(id, started, ended, `/p/${id}.jsonl`)
  db.prepare(
    `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
     VALUES (?, 'session', ?, 1, 1, 1, 'ok', 0, ?)`
  ).run(`/p/${id}.jsonl`, id, OLD)
}
function addChildren(id: string, at: string): void {
  db.prepare('INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES (?, ?, ?)').run(
    `m-${id}`,
    id,
    at
  )
  db.prepare(
    `INSERT INTO usage_rollup (hour_start, session_id, model_key, request_count, computed_at)
     VALUES (?, ?, 'sonnet', 1, ?)`
  ).run(at, id, at)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-ret-'))
  db = openStore(join(dir, 'test.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('cutoffFor', () => {
  it('is null for Forever and now minus days otherwise', () => {
    expect(cutoffFor(null, 0)).toBeNull()
    const now = Date.parse('2026-11-15T00:00:00.000Z')
    const c = cutoffFor(30, now)!
    expect(c.ms).toBe(now - 30 * 86400000)
    expect(c.iso).toBe('2026-10-16T00:00:00.000Z')
  })
})

describe('applyRetention', () => {
  it('expires by last activity: an old start with recent end is kept in full', () => {
    addSession('active', OLD, NEW)
    addChildren('active', OLD) // old message inside a recently active session
    addSession('stale', OLD, OLD)
    addChildren('stale', OLD)
    expect(previewRetention(db, CUT)).toEqual({ sessionsToDelete: 1 })
    const r = applyRetention(db, CUT)
    expect(r).toEqual({ sessionsDeleted: 1, fileRowsDeleted: 1 })
    expect(count('sessions')).toBe(1)
    expect(count('api_messages', "session_id='active'")).toBe(1)
    expect(count('source_files', "session_id='active'")).toBe(1)
  })

  it('falls back to started_at when ended_at is NULL; both NULL are never deleted', () => {
    addSession('a', OLD, null)
    addSession('b', NEW, null)
    addSession('c', null, null)
    expect(previewRetention(db, CUT).sessionsToDelete).toBe(1)
    applyRetention(db, CUT)
    const ids = (
      db.prepare('SELECT session_id FROM sessions ORDER BY 1').all() as { session_id: string }[]
    ).map((r) => r.session_id)
    expect(ids).toEqual(['b', 'c'])
  })

  it('cascades rollup and message rows', () => {
    addSession('s', OLD, OLD)
    addChildren('s', OLD)
    applyRetention(db, CUT)
    expect(count('usage_rollup')).toBe(0)
    expect(count('api_messages')).toBe(0)
  })

  it('deletes user labels with the session and prunes names no session uses', () => {
    addSession('old', OLD, OLD)
    addSession('new', NEW, NEW)
    ensureDefaultLabels(db)
    db.prepare("INSERT INTO tags (name, kept) VALUES ('added', 1)").run()
    const base = { title: null, task: null, taskTypes: [], rating: null, note: null }
    updateSessionLabels(db, {
      ...base,
      sessionId: 'old',
      project: 'gone',
      tags: ['only-old', 'shared']
    })
    updateSessionLabels(db, { ...base, sessionId: 'new', project: 'kept', tags: ['shared'] })
    applyRetention(db, CUT)
    expect(count('session_labels')).toBe(1)
    expect(count('session_tags', "session_id='old'")).toBe(0)
    const names = (t: string): string[] =>
      (db.prepare(`SELECT name FROM ${t} ORDER BY name`).all() as { name: string }[]).map(
        (r) => r.name
      )
    expect(names('projects')).toEqual(['kept'])
    // A name added in Labels outlives every session.
    expect(names('tags')).toEqual(['added', 'shared'])
  })

  it('removes main and subagent file rows together, and a subagent-only session', () => {
    addSession('s', OLD, OLD)
    db.prepare(
      `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
       VALUES ('/p/s/agent-1.jsonl', 'subagent', 's', 1, 1, 1, 'ok', 0, ?)`
    ).run(OLD)
    db.prepare('DELETE FROM source_files WHERE path = ?').run('/p/s.jsonl')
    expect(applyRetention(db, CUT)).toEqual({ sessionsDeleted: 1, fileRowsDeleted: 1 })
    expect(count('source_files')).toBe(0)
  })

  it('deleting file rows alone never deletes sessions', () => {
    addSession('s', OLD, OLD)
    db.prepare('DELETE FROM source_files').run()
    expect(count('sessions')).toBe(1)
  })

  it('batches more than 1000 sessions', () => {
    const ins = db.prepare(
      'INSERT INTO sessions (session_id, started_at, ended_at, source_path) VALUES (?, ?, ?, ?)'
    )
    const insF = db.prepare(
      `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
       VALUES (?, 'session', ?, 1, 1, 1, 'ok', 0, ?)`
    )
    db.transaction(() => {
      for (let i = 0; i < 1203; i++) {
        ins.run(`s${i}`, OLD, OLD, `/p/${i}`)
        insF.run(`/p/${i}`, `s${i}`, OLD)
      }
      ins.run('keep', NEW, NEW, '/p/keep')
    })()
    expect(applyRetention(db, CUT, { batchSize: 100 })).toEqual({
      sessionsDeleted: 1203,
      fileRowsDeleted: 1203
    })
    expect(count('sessions')).toBe(1)
  })

  it('Forever (null cutoff) deletes nothing', () => {
    addSession('s', OLD, OLD)
    const c = cutoffFor(null)
    if (c) applyRetention(db, c.iso)
    expect(count('sessions')).toBe(1)
  })
})
