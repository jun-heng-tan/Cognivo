import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recomputeStale } from '../../../../src/main/domains/analysis/recompute-stale'
import { repriceAll } from '../../../../src/main/domains/analysis/reprice'
import { loadBundledPriceList } from '../../../../src/main/domains/pricing'
import { openStore } from '../../../../src/main/store/connection'
import { effectivePricing, type EffectivePricing } from '../../../../src/shared/pricing'

const NOW = '2026-10-31T00:00:00.000Z'
let dir: string
let db: Database.Database
let pricing: EffectivePricing

const list = (): EffectivePricing => {
  const l = loadBundledPriceList()
  if (!l.ok) throw new Error(l.error)
  return effectivePricing(l.list, {})
}
const seed = (sid: string, ...models: (string | null)[]): void => {
  db.prepare("INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')").run(sid)
  models.forEach((model, i) =>
    db
      .prepare(
        `INSERT INTO api_messages (message_id, session_id, model, occurred_at, input_tokens, output_tokens,
           cache_creation_5m_tokens, cache_creation_1h_tokens, cache_creation_tokens, cache_read_tokens)
         VALUES (?, ?, ?, '2026-10-30T10:00:00.000Z', 1000, 500, 0, 0, 0, 0)`
      )
      .run(`${sid}-${i}`, sid, model)
  )
}
const msgs = (sid: string) =>
  db
    .prepare(
      'SELECT cost_status s, derived_cost_micro_usd c FROM api_messages WHERE session_id = ? ORDER BY message_id'
    )
    .all(sid) as { s: string | null; c: number | null }[]
const roll = (sid: string) =>
  db.prepare('SELECT * FROM usage_rollup WHERE session_id = ?').all(sid) as Record<
    string,
    number | null
  >[]
const scaled = (p: EffectivePricing, k: number): EffectivePricing => ({
  ...p,
  models: p.models.map((m) => ({
    ...m,
    input: m.input * k,
    output: m.output * k,
    cacheWrite5m: m.cacheWrite5m * k,
    cacheWrite1h: m.cacheWrite1h * k,
    cacheRead: m.cacheRead * k
  }))
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'reprice-'))
  db = openStore(join(dir, 'app.db'))
  pricing = list()
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('recomputeStale pricing', () => {
  it('prices touched sessions and sums priced + fallback only', () => {
    seed('a', 'claude-sonnet-5-5', 'claude-sonnet-9-9', 'mystery-model', null, 'claude-sonnet-5-5')
    db.prepare("UPDATE api_messages SET output_tokens = NULL WHERE message_id = 'a-4'").run()
    recomputeStale(db, { touchedSessionIds: ['a'], now: NOW, pricing })
    expect(
      msgs('a')
        .map((m) => m.s)
        .sort()
    ).toEqual(['fallback', 'incomplete', 'priced', 'unpriced', 'unpriced'])
    const cost = msgs('a')
      .filter((m) => m.s === 'priced' || m.s === 'fallback')
      .reduce((t, m) => t + (m.c ?? 0), 0)
    const rows = roll('a')
    const total = rows.reduce((t, r) => t + (r.cost_micro_usd ?? 0), 0)
    expect(total).toBe(cost)
    expect(rows.reduce((t, r) => t + (r.unpriced_count ?? 0), 0)).toBe(2)
    expect(rows.reduce((t, r) => t + (r.incomplete_count ?? 0), 0)).toBe(1)
    expect(rows[0]).not.toHaveProperty('fallback_count')
  })

  it('cost is NULL when no message in the bucket is priced', () => {
    seed('a', 'mystery-model')
    recomputeStale(db, { touchedSessionIds: ['a'], now: NOW, pricing })
    expect(roll('a')[0]).toMatchObject({
      cost_micro_usd: null,
      unpriced_count: 1,
      incomplete_count: 0
    })
  })

  it('null pricing leaves costs NULL and does not flag sessions as incomplete', () => {
    seed('a', 'claude-sonnet-5-5')
    recomputeStale(db, { touchedSessionIds: ['a'], now: NOW, pricing: null })
    expect(msgs('a')[0]).toEqual({ s: null, c: null })
    expect(roll('a')[0].cost_micro_usd).toBeNull()
    expect(
      recomputeStale(db, { touchedSessionIds: [], now: NOW, pricing: null }).sessionsRecomputed
    ).toBe(0)
  })

  it('a session with NULL cost_status is picked up even when untouched', () => {
    seed('a', 'claude-sonnet-5-5')
    recomputeStale(db, { touchedSessionIds: ['a'], now: NOW, pricing: null })
    const r = recomputeStale(db, { touchedSessionIds: [], now: NOW, pricing })
    expect(r.sessionsRecomputed).toBe(1)
    expect(msgs('a')[0].s).toBe('priced')
    expect(roll('a')[0].cost_micro_usd).toBe(msgs('a')[0].c)
  })
})

describe('repriceAll', () => {
  it('changes every message and rollup cost with a changed price list', () => {
    seed('a', 'claude-sonnet-5-5')
    seed('b', 'claude-sonnet-5-5')
    recomputeStale(db, { touchedSessionIds: null, now: NOW, pricing })
    const before = msgs('a')[0].c!
    const progress: [number, number][] = []
    const r = repriceAll(db, scaled(pricing, 2), { onProgress: (d, t) => progress.push([d, t]) })
    expect(r).toEqual({ sessions: 2, cancelled: false })
    expect(progress.at(-1)).toEqual([2, 2])
    for (const s of ['a', 'b']) {
      expect(msgs(s)[0].c).toBe(before * 2)
      expect(roll(s)[0].cost_micro_usd).toBe(before * 2)
    }
  })

  it('keeps the cached session cost in step with the new prices', () => {
    seed('a', 'claude-sonnet-5-5', 'claude-sonnet-5-5')
    recomputeStale(db, { touchedSessionIds: null, now: NOW, pricing })
    const cached = () =>
      (
        db.prepare("SELECT cost_micro_usd c FROM session_metrics WHERE session_id = 'a'").get() as {
          c: number | null
        }
      ).c
    const before = cached()!
    expect(before).toBe(roll('a').reduce((t, r) => t + (r.cost_micro_usd ?? 0), 0))
    repriceAll(db, scaled(pricing, 3), { now: NOW })
    expect(cached()).toBe(before * 3)
    expect(cached()).toBe(roll('a').reduce((t, r) => t + (r.cost_micro_usd ?? 0), 0))
  })

  it('cancel after N sessions leaves earlier sessions new and later ones old', () => {
    for (const s of ['a', 'b', 'c']) seed(s, 'claude-sonnet-5-5')
    recomputeStale(db, { touchedSessionIds: null, now: NOW, pricing })
    const old = msgs('a')[0].c!
    let checks = 0
    const r = repriceAll(db, scaled(pricing, 2), { shouldCancel: () => ++checks > 1 })
    expect(r).toEqual({ sessions: 1, cancelled: true })
    const costs = ['a', 'b', 'c'].map((s) => msgs(s)[0].c)
    expect(costs.filter((c) => c === old * 2)).toHaveLength(1)
    expect(costs.filter((c) => c === old)).toHaveLength(2)
  })

  it('a failure rolls back that session only; earlier sessions keep new prices', () => {
    seed('a', 'claude-sonnet-5-5')
    seed('b', 'claude-sonnet-5-5', 'claude-opus-5-5')
    recomputeStale(db, { touchedSessionIds: null, now: NOW, pricing })
    const oldB = msgs('b')
    const oldA = msgs('a')[0].c!
    // Throws while pricing the second message of session b.
    const bad = scaled(pricing, 2)
    const models = bad.models
    Object.defineProperty(
      models.find((m) => m.id === 'claude-opus-5-5')!,
      'input',
      {
        get() {
          throw new Error('boom')
        }
      }
    )
    expect(() => repriceAll(db, bad)).toThrow('boom')
    expect(msgs('a')[0].c).toBe(oldA * 2)
    expect(msgs('b')).toEqual(oldB)
  })
})
