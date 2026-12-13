import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recomputeSessionMetrics } from '../../../../src/main/domains/analysis/session-metrics-job'
import { importHistory } from '../../../../src/main/domains/importer'
import { openStore } from '../../../../src/main/store/connection'

const FIX = join(__dirname, '..', '..', '..', 'fixtures')
const SESSION = 'sess-0001'
const NOW = '2026-10-31T00:00:00.000Z'

let dir: string
let db: Database.Database

const metrics = (id = SESSION) =>
  db.prepare('SELECT * FROM session_metrics WHERE session_id = ?').get(id) as Record<
    string,
    unknown
  >
const run = (sessionIds?: string[]) => recomputeSessionMetrics(db, { sessionIds, now: NOW })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-sc-'))
  const root = join(dir, 'projects')
  const proj = join(root, '-p')
  mkdirSync(join(proj, SESSION, 'subagents'), { recursive: true })
  copyFileSync(join(FIX, 'sample-session-2.1.308.jsonl'), join(proj, `${SESSION}.jsonl`))
  copyFileSync(
    join(FIX, 'sample-subagent-2.1.308.jsonl'),
    join(proj, SESSION, 'subagents', 'agent-agent-xyz.jsonl')
  )
  writeFileSync(join(proj, SESSION, 'subagents', 'agent-agent-xyz.meta.json'), '{"agentType":"x"}')
  db = openStore(join(dir, 'test.db'))
  importHistory(db, { retentionDays: null, sources: [root] })
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('recomputeSessionMetrics', () => {
  it('totals tokens over every message of the session, including the subagent', () => {
    // msg_A in 100 / out 50, msg_S1 (subagent) in 10 / out 5
    expect(run()).toEqual({ sessionsUpdated: 1 })
    expect(metrics()).toMatchObject({
      total_input_tokens: 110,
      total_output_tokens: 55,
      computed_at: NOW
    })
  })

  it('totals cache read and cache creation tokens, NULL when any message lacks one', () => {
    // msg_A cache read 20 / creation 30, msg_S1 0 / 0
    run()
    expect(metrics()).toMatchObject({
      total_cache_read_tokens: 20,
      total_cache_creation_tokens: 30
    })
    db.prepare("UPDATE api_messages SET cache_read_tokens = NULL WHERE message_id = 'msg_S1'").run()
    run()
    expect(metrics()).toMatchObject({
      total_cache_read_tokens: null,
      total_cache_creation_tokens: 30
    })
  })

  it('counts turns and errored tool calls', () => {
    run()
    const turns = db.prepare('SELECT COUNT(*) n FROM turns WHERE session_id = ?').get(SESSION) as {
      n: number
    }
    const errs = db
      .prepare('SELECT COUNT(*) n FROM tool_events WHERE session_id = ? AND is_error = 1')
      .get(SESSION) as { n: number }
    expect(errs.n).toBeGreaterThan(0)
    expect(metrics()).toMatchObject({
      turn_count: turns.n,
      error_count: errs.n,
      error_count_reason: null
    })
  })

  it('treats no tool calls as zero errors, but unrecorded outcomes as not available', () => {
    db.prepare('UPDATE tool_events SET is_error = NULL').run()
    run()
    expect(metrics()).toMatchObject({ error_count: null, error_count_reason: 'no_error_data' })
    db.prepare('DELETE FROM tool_events').run()
    run()
    expect(metrics()).toMatchObject({ error_count: 0, error_count_reason: null })
  })

  describe('cost', () => {
    const price = (id: string, status: string | null, cost: number | null) =>
      db
        .prepare(
          'UPDATE api_messages SET cost_status = ?, derived_cost_micro_usd = ? WHERE message_id = ?'
        )
        .run(status, cost, id)

    it('is NULL with pricing_unavailable before any message is priced', () => {
      run()
      expect(metrics()).toMatchObject({
        cost_micro_usd: null,
        cost_subagent_micro_usd: null,
        cost_reason: 'pricing_unavailable',
        uncosted_message_count: 0
      })
    })

    it('sums priced and fallback costs and splits out the subagent share', () => {
      price('msg_A', 'priced', 1_000)
      price('msg_S1', 'fallback', 250)
      run()
      expect(metrics()).toMatchObject({
        cost_micro_usd: 1_250,
        cost_subagent_micro_usd: 250,
        cost_reason: null,
        uncosted_message_count: 0
      })
    })

    it('counts unpriced messages left out of a partial cost', () => {
      price('msg_A', 'priced', 1_000)
      price('msg_S1', 'unpriced', null)
      run()
      expect(metrics()).toMatchObject({
        cost_micro_usd: 1_000,
        cost_subagent_micro_usd: null,
        uncosted_message_count: 1
      })
    })

    it('gives the reason when nothing is priced', () => {
      price('msg_A', 'incomplete', null)
      price('msg_S1', 'unpriced', null)
      run()
      expect(metrics()).toMatchObject({ cost_micro_usd: null, cost_reason: 'unpriced' })
      price('msg_S1', 'incomplete', null)
      run()
      expect(metrics()).toMatchObject({ cost_micro_usd: null, cost_reason: 'incomplete' })
    })

    it('is NULL with no_usage for a session without messages', () => {
      db.prepare("INSERT INTO sessions (session_id, source_path) VALUES ('empty', 'p')").run()
      run(['empty'])
      expect(metrics('empty')).toMatchObject({
        cost_micro_usd: null,
        cost_reason: 'no_usage',
        total_input_tokens: null,
        turn_count: 0,
        error_count: 0
      })
    })
  })

  it('leaves the other signals NULL with a not_computed_yet reason', () => {
    run()
    expect(metrics()).toMatchObject({
      human_reject_count: null,
      human_reject_count_reason: 'not_computed_yet',
      interruption_count: null,
      interruption_count_reason: 'not_computed_yet',
      rework_count: null,
      rework_count_reason: 'not_computed_yet',
      health_group: null,
      health_reason: 'not_computed_yet'
    })
  })

  it('keeps NULL tokens NULL in the totals', () => {
    db.prepare("UPDATE api_messages SET input_tokens = NULL WHERE message_id = 'msg_A'").run()
    run()
    expect(metrics()).toMatchObject({ total_input_tokens: null, total_output_tokens: 55 })
  })

  it('is idempotent and never touches measured_* columns', () => {
    const measured = () =>
      JSON.stringify(
        db
          .prepare(
            `SELECT measured_api_duration_ms, measured_lines_added, measured_lines_removed FROM sessions`
          )
          .all()
      )
    const before = measured()
    run()
    const first = metrics()
    run()
    expect(metrics()).toEqual(first)
    expect(measured()).toBe(before)
  })

  it('only recomputes the requested sessions', () => {
    expect(run(['no-such-session'])).toEqual({ sessionsUpdated: 0 })
    expect(metrics()).toBeUndefined()
  })
})
