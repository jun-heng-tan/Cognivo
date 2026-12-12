import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hourOf, recomputeUsageRollup } from '../../../src/analysis-engine/usage-rollup'
import { openStore } from '../../../src/main/store/connection'

const NOW = '2026-10-31T00:00:00.000Z'
const S = 'sess-r'
let dir: string
let db: Database.Database
let seq = 0

interface Msg {
  at: string
  model?: string | null
  tin?: number | null
  tout?: number | null
  cc?: number | null
  cr?: number | null
}
const add = (m: Msg): void => {
  const v = (x: number | null | undefined, d: number): number | null => (x === undefined ? d : x)
  const cc = v(m.cc, 0)
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, model, occurred_at, input_tokens, output_tokens,
       cache_creation_5m_tokens, cache_creation_1h_tokens, cache_creation_tokens, cache_read_tokens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `m${++seq}`,
    S,
    m.model === undefined ? 'claude-sonnet-5-5' : m.model,
    m.at,
    v(m.tin, 10),
    v(m.tout, 5),
    cc,
    cc === null ? null : 0,
    cc,
    v(m.cr, 0)
  )
}
const rollup = () =>
  db
    .prepare('SELECT * FROM usage_rollup WHERE session_id = ? ORDER BY hour_start, model_key')
    .all(S) as Record<string, unknown>[]
const run = (ids?: string[]) => recomputeUsageRollup(db, { sessionIds: ids, now: NOW })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-ur-'))
  db = openStore(join(dir, 'test.db'))
  db.prepare(
    `INSERT INTO source_files (path, kind, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
     VALUES ('p', 'session', 1, 1, 1, 'ok', 0, ?)`
  ).run(NOW)
  db.prepare("INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')").run(S)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('recomputeUsageRollup', () => {
  it('buckets by UTC hour across an hour and a day boundary', () => {
    add({ at: '2026-10-30T23:59:59.999Z' })
    add({ at: '2026-10-31T00:00:00.000Z' })
    add({ at: '2026-10-31T00:59:00.000Z' })
    run()
    const rows = rollup()
    expect(rows.map((r) => [r.hour_start, r.request_count])).toEqual([
      ['2026-10-30T23:00:00.000Z', 1],
      ['2026-10-31T00:00:00.000Z', 2]
    ])
    expect(rows[1]).toMatchObject({ input_tokens: 20, output_tokens: 10, computed_at: NOW })
  })

  it('keys a null model as unknown and normalises dated model ids', () => {
    add({ at: '2026-10-31T01:00:00.000Z', model: 'claude-sonnet-5-5-20261001' })
    add({ at: '2026-10-31T01:00:00.000Z', model: null })
    run()
    expect(
      rollup()
        .map((r) => r.model_key)
        .sort()
    ).toEqual(['claude-sonnet-5-5', 'unknown'])
  })

  it('sums priced and fallback cost, and counts unpriced and incomplete separately', () => {
    for (let i = 0; i < 5; i++) add({ at: '2026-10-31T01:00:00.000Z' })
    const status = db.prepare(
      'UPDATE api_messages SET cost_status = ?, derived_cost_micro_usd = ? WHERE message_id = ?'
    )
    status.run('priced', 100, `m${seq - 4}`)
    status.run('fallback', 30, `m${seq - 3}`)
    status.run('unpriced', null, `m${seq - 2}`)
    status.run('incomplete', null, `m${seq - 1}`)
    // m{seq} keeps cost_status NULL: not priced yet, neither counted nor summed.
    run()
    expect(rollup()[0]).toMatchObject({
      request_count: 5,
      cost_micro_usd: 130,
      unpriced_count: 1,
      incomplete_count: 1
    })
  })

  it('keeps NULL tokens NULL, and sums the non-null ones', () => {
    add({ at: '2026-10-31T03:00:00.000Z', tin: null, tout: null, cc: null, cr: null })
    run()
    expect(rollup()[0]).toMatchObject({
      input_tokens: null,
      output_tokens: null,
      cache_creation_tokens: null,
      cache_read_tokens: null
    })
    add({ at: '2026-10-31T03:30:00.000Z', tin: 7 })
    run()
    expect(rollup()[0]).toMatchObject({ input_tokens: 7, request_count: 2 })
  })

  it('is idempotent', () => {
    add({ at: '2026-10-31T04:00:00.000Z' })
    add({ at: '2026-10-31T05:00:00.000Z', model: 'claude-haiku-5-5' })
    run()
    const first = rollup()
    run([S])
    expect(rollup()).toEqual(first)
    expect(first).toHaveLength(2)
  })
})

describe('hourOf', () => {
  it('floors to the UTC hour, before 1970 too, and returns null for an unparseable time', () => {
    expect(hourOf('2026-10-31T10:59:59.999Z')).toBe('2026-10-31T10:00:00.000Z')
    expect(hourOf('2026-10-31T10:30:00+05:30')).toBe('2026-10-31T05:00:00.000Z')
    expect(hourOf('1969-12-31T23:30:00.000Z')).toBe('1969-12-31T23:00:00.000Z')
    expect(hourOf('not a time')).toBeNull()
  })
})
