import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import {
  createSessionMetricsWriter,
  type SessionMetricsValues
} from '../../../../src/main/store/repositories/session-metrics'

const NOW = '2026-10-31T00:00:00.000Z'
const VALUES: SessionMetricsValues = {
  tin: 1,
  tout: 2,
  tcr: 3,
  tcc: 4,
  cost: 5,
  subCost: null,
  costReason: null,
  uncosted: 0,
  turns: 6,
  errs: null,
  errsReason: 'no_error_data'
}

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-metrics-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
  db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES ('s1', 'p')`).run()
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const row = () => db.prepare('SELECT * FROM session_metrics WHERE session_id = ?').get('s1')

describe('createSessionMetricsWriter', () => {
  it('reads messages in message_id order, tool counts and the turn count', () => {
    const add = db.prepare(
      `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES (?, 's1', '2026-10-30T10:00:00.000Z')`
    )
    add.run('b')
    add.run('a')
    const w = createSessionMetricsWriter(db)
    expect(w.messages('s1').map((m) => m.agent_id)).toEqual([null, null])
    expect(w.toolCounts('s1')).toEqual({ n: 0, known: 0, errs: 0 })
    expect(w.turnCount('s1')).toBe(0)
  })

  it('inserts with the signal reasons not computed yet', () => {
    createSessionMetricsWriter(db).upsert('s1', VALUES, NOW)
    expect(row()).toMatchObject({
      total_input_tokens: 1,
      cost_micro_usd: 5,
      turn_count: 6,
      error_count: null,
      error_count_reason: 'no_error_data',
      human_reject_count_reason: 'not_computed_yet',
      health_reason: 'not_computed_yet',
      computed_at: NOW
    })
  })

  it('keeps the signal reason columns on update', () => {
    const w = createSessionMetricsWriter(db)
    w.upsert('s1', VALUES, NOW)
    db.prepare(
      `UPDATE session_metrics SET rework_count_reason = 'computed' WHERE session_id = 's1'`
    ).run()
    w.upsert('s1', { ...VALUES, tin: 9 }, '2026-11-01T00:00:00.000Z')
    expect(row()).toMatchObject({
      total_input_tokens: 9,
      rework_count_reason: 'computed',
      computed_at: '2026-11-01T00:00:00.000Z'
    })
  })
})
