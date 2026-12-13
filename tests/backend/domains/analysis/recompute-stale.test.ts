import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recomputeStale } from '../../../../src/main/domains/analysis/recompute-stale'
import { importHistory } from '../../../../src/main/domains/importer'
import { openStore } from '../../../../src/main/store/connection'
import { writeSyntheticHistory } from '../../../helpers/synthetic-history'

const NOW = '2026-10-31T00:00:00.000Z'
let dir: string
let db: Database.Database

const run = (touched?: string[] | null) =>
  recomputeStale(db, { touchedSessionIds: touched, now: NOW })
const rollupSessions = (): number =>
  (db.prepare('SELECT COUNT(DISTINCT session_id) n FROM usage_rollup').get() as { n: number }).n
const seed = (id: string): void => {
  db.prepare("INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')").run(id)
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, model, occurred_at, input_tokens, output_tokens,
       cache_creation_5m_tokens, cache_creation_1h_tokens, cache_creation_tokens, cache_read_tokens)
     VALUES (?, ?, 'claude-sonnet-5-5', '2026-10-30T10:00:00.000Z', 10, 5, 0, 0, 0, 0)`
  ).run(`m-${id}`, id)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stale-'))
  db = openStore(join(dir, 'app.db'))
  db.prepare(
    `INSERT INTO source_files (path, kind, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
     VALUES ('p', 'session', 1, 1, 1, 'ok', 0, ?)`
  ).run(NOW)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('recomputeStale', () => {
  it('cancelled import still yields rollup rows for finished files', () => {
    const root = join(dir, 'hist')
    writeSyntheticHistory(root, 3, 3000)
    let batches = 0
    const summary = importHistory(db, {
      retentionDays: null,
      sources: [root],
      shouldCancel: () => ++batches > 2
    })
    expect(summary.cancelled).toBe(true)
    run(summary.touchedSessionIds)
    expect(rollupSessions()).toBe(summary.touchedSessionIds?.length)
    expect(rollupSessions()).toBeGreaterThan(0)
  })

  it('repair finds a session with messages but no rollup, without it being touched this run', () => {
    seed('a')
    run(['a'])
    seed('b') // e.g. finished file of an earlier cancelled run, not touched now
    const r = run([])
    expect(r.full).toBe(false)
    expect(r.sessionsRecomputed).toBe(1)
    expect(rollupSessions()).toBe(2)
  })

  it('does no work when nothing changed', () => {
    seed('a')
    run(['a'])
    const r = run([])
    expect(r).toMatchObject({
      full: false,
      sessionsRecomputed: 0,
      metricsUpdated: 0,
      rollupRows: 0
    })
  })

  it('recomputes everything when the touched set is unknown (null)', () => {
    seed('a')
    seed('b')
    const r = run(null)
    expect(r.full).toBe(true)
    expect(r.sessionsRecomputed).toBe(2)
    expect(rollupSessions()).toBe(2)
  })
})
