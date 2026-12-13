import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDashboard, getDashboardData } from '../../../../src/main/domains/dashboard/dashboard'
import { parseDashboardRequest } from '../../../../src/main/domains/period/request'
import { projectName } from '../../../../src/main/common/project-name'
import type {
  ConsentState,
  DashboardRangeId,
  DashboardSelection
} from '../../../../src/shared/ipc-contract'
import {
  createSettingsStore,
  getSettingsPath,
  type SettingsStore
} from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'

const LA = 'America/Los_Angeles'
const IN = 'Asia/Kolkata'
const NOW = new Date('2026-10-31T20:00:00.000Z') // 13:00 PDT, 01:30 Nov 1 in Kolkata
const at = (d: Date) => () => d
const NOWISO = NOW.toISOString()

const withStatus = (status: ConsentState['status']) =>
  ({
    getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
  }) as unknown as SettingsStore
const granted = () => withStatus('granted')
const costState = (state: 'current' | 'stale') => ({ costState: () => state })

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-dash-'))
  db = openStore(join(dir, 't.db'))
  db.prepare(
    `INSERT INTO source_files (path, kind, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
     VALUES ('p', 'session', 1, 1, 1, 'ok', 0, ?)`
  ).run(NOWISO)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

interface S {
  cwd?: string | null
  title?: string | null
  start?: string | null
  end?: string | null
}
function session(id: string, s: S = {}): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, title, started_at, ended_at, source_path)
     VALUES (?, ?, ?, ?, ?, 'p')`
  ).run(id, s.cwd ?? '/home/u/proj-a', s.title ?? null, s.start ?? null, s.end ?? null)
}
function hour(
  h: string,
  id: string,
  o: {
    model?: string
    reqs?: number
    tin?: number | null
    tout?: number
    cost?: number | null
    unpriced?: number
    incomplete?: number
  } = {}
): void {
  db.prepare(
    `INSERT INTO usage_rollup (hour_start, session_id, model_key, request_count, input_tokens, output_tokens,
       cache_creation_tokens, cache_read_tokens, cost_micro_usd, unpriced_count, incomplete_count, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)`
  ).run(
    h,
    id,
    o.model ?? 'claude-sonnet-5-5',
    o.reqs ?? 1,
    o.tin === undefined ? 10 : o.tin,
    o.tout ?? 5,
    o.cost ?? null,
    o.unpriced ?? 0,
    o.incomplete ?? 0,
    NOWISO
  )
}
const SONNET = 'claude-sonnet-5-5'
const get = (r: DashboardRangeId | DashboardSelection, tz = LA, now = NOW) =>
  getDashboardData(db, typeof r === 'string' ? { range: r } : r, { now: at(now), timeZone: tz })
const custom = (from: string, to: string): DashboardSelection => ({ range: 'custom', from, to })
const byStart = (d: ReturnType<typeof get>) =>
  new Map(d.points.map((p) => [p.bucketStart, p.microUsd]))

describe('dashboard ranges', () => {
  it('today: local midnight to now, hourly buckets', () => {
    session('a')
    hour('2026-10-31T08:00:00.000Z', 'a', { cost: 100 }) // 01:00 PDT today
    session('b')
    hour('2026-10-31T06:00:00.000Z', 'b', { cost: 999 }) // 23:00 PDT yesterday: excluded
    const d = get('today')
    expect(d.range).toMatchObject({
      id: 'today',
      fromIso: '2026-10-31T07:00:00.000Z',
      toIso: NOWISO,
      granularity: 'hour',
      timeZone: LA
    })
    expect(d.points[0]).toEqual({ bucketStart: '2026-10-31T07:00:00.000Z', microUsd: null })
    expect(byStart(d).get('2026-10-31T08:00:00.000Z')).toBe(100)
    expect(d.points).toHaveLength(14)
    expect(d.headline.spend).toMatchObject({ microUsd: 100, label: 'estimated', sessionCount: 1 })
  })

  it('7d and 30d: day buckets including today', () => {
    session('a')
    hour('2026-10-25T20:00:00.000Z', 'a', { cost: 5 }) // Oct 25 PDT = first day of 7d
    session('b')
    hour('2026-10-24T20:00:00.000Z', 'b', { cost: 7 }) // outside 7d
    const d7 = get('7d')
    expect(d7.range.granularity).toBe('day')
    expect(d7.range.fromIso).toBe('2026-10-25T07:00:00.000Z')
    expect(d7.points).toHaveLength(7)
    expect(d7.points[0]).toEqual({ bucketStart: '2026-10-25T07:00:00.000Z', microUsd: 5 })
    expect(d7.headline.spend.microUsd).toBe(5)
    const d30 = get('30d')
    expect(d30.points).toHaveLength(30)
    expect(d30.headline.spend.microUsd).toBe(12)
  })

  it('all: day granularity up to 120 days, week beyond', () => {
    session('a')
    hour('2026-09-01T12:00:00.000Z', 'a', { cost: 3 })
    const d = get('all')
    expect(d.range.granularity).toBe('day')
    expect(d.range.fromIso).toBe('2026-09-01T12:00:00.000Z')
    expect(d.points[0]!.bucketStart).toBe('2026-09-01T07:00:00.000Z')
    session('c')
    hour('2026-01-05T12:00:00.000Z', 'c', { cost: 4 }) // Monday
    const w = get('all')
    expect(w.range.granularity).toBe('week')
    expect(w.points[0]).toEqual({ bucketStart: '2026-01-05T08:00:00.000Z', microUsd: 4 })
    expect(w.points.some((p) => p.microUsd === null)).toBe(true)
    expect(w.headline.spend.microUsd).toBe(7)
  })
})

describe('custom ranges', () => {
  it('past span: local midnight of from to the end of to, day buckets', () => {
    const d = get(custom('2026-10-20', '2026-10-22'))
    expect(d.range).toMatchObject({
      id: 'custom',
      fromIso: '2026-10-20T07:00:00.000Z',
      toIso: '2026-10-23T06:59:59.999Z',
      granularity: 'day',
      timeZone: LA
    })
    expect(d.points.map((p) => p.bucketStart)).toEqual([
      '2026-10-20T07:00:00.000Z',
      '2026-10-21T07:00:00.000Z',
      '2026-10-22T07:00:00.000Z'
    ])
  })

  it('includes the last hour of the end day and excludes the next midnight', () => {
    session('a')
    hour('2026-10-20T06:00:00.000Z', 'a', { cost: 50 }) // 23:00 PDT Oct 19: before
    hour('2026-10-20T07:00:00.000Z', 'a', { cost: 1 }) // 00:00 PDT Oct 20: first hour
    hour('2026-10-23T06:00:00.000Z', 'a', { cost: 10 }) // 23:00 PDT Oct 22: last hour
    hour('2026-10-23T07:00:00.000Z', 'a', { cost: 99 }) // 00:00 PDT Oct 23: after
    const d = get(custom('2026-10-20', '2026-10-22'))
    expect(d.headline.spend.microUsd).toBe(11)
    expect(d.points.reduce((t, p) => t + (p.microUsd ?? 0), 0)).toBe(11)
  })

  it('ends at now when the span ends today; a future end is clamped to today', () => {
    const parsed = parseDashboardRequest(custom('2026-10-25', '2026-12-01'), {
      now: at(NOW),
      timeZone: LA
    })
    expect(parsed).toEqual(custom('2026-10-25', '2026-10-31'))
    const d = get(parsed!)
    expect(d.range.toIso).toBe(NOWISO)
    expect(d.points).toHaveLength(7)
  })

  it('granularity: one day hourly, up to 120 days daily, weekly beyond', () => {
    const one = get(custom('2026-10-20', '2026-10-20'))
    expect(one.range.granularity).toBe('hour')
    expect(one.points).toHaveLength(24)
    const d120 = get(custom('2026-07-04', '2026-10-31'))
    expect(d120.range.granularity).toBe('day')
    expect(d120.points).toHaveLength(120)
    expect(get(custom('2026-07-03', '2026-10-31')).range.granularity).toBe('week')
  })

  it('uses local midnight in Kolkata (18:30Z)', () => {
    const d = get(custom('2026-10-29', '2026-10-30'), IN)
    expect(d.range.fromIso).toBe('2026-10-28T18:30:00.000Z')
    expect(d.range.toIso).toBe('2026-10-30T18:29:59.999Z')
  })

  it('spans the DST fall back day in Los Angeles', () => {
    const d = get(custom('2026-10-31', '2026-11-02'), LA, new Date('2026-11-05T20:00:00.000Z'))
    expect(d.points.map((p) => p.bucketStart)).toEqual([
      '2026-10-31T07:00:00.000Z',
      '2026-11-01T07:00:00.000Z',
      '2026-11-02T08:00:00.000Z'
    ])
    expect(d.range.toIso).toBe('2026-11-03T07:59:59.999Z')
  })

  it('scopes models, projects, sessions and tool errors to the span', () => {
    session('in', { cwd: '/w/proj-in', start: '2026-10-21T18:00:00.000Z' })
    hour('2026-10-21T18:00:00.000Z', 'in', { cost: 5, model: SONNET })
    session('out', { cwd: '/w/proj-out', start: '2026-10-25T18:00:00.000Z' })
    hour('2026-10-25T18:00:00.000Z', 'out', { cost: 7, model: 'claude-opus-5-5' })
    db.prepare(
      `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES ('m', 'in', '2026-10-21T18:00:00.000Z')`
    ).run()
    const ins = db.prepare(
      `INSERT INTO tool_events (tool_use_id, message_id, session_id, tool_name, occurred_at, is_error)
       VALUES (?, 'm', 'in', 'Bash', ?, ?)`
    )
    ins.run('t1', '2026-10-21T18:00:00.000Z', 1)
    ins.run('t2', '2026-10-21T18:00:00.000Z', 0)
    ins.run('t3', '2026-10-25T18:00:00.000Z', 1) // outside the span
    const d = get(custom('2026-10-20', '2026-10-22'))
    expect(d.byModel.map((m) => m.model)).toEqual([SONNET])
    expect(d.byProject.map((p) => p.name)).toEqual(['proj-in'])
    expect(d.headline.sessions.value).toBe(1)
    expect(d.headline.toolErrorRate).toMatchObject({ value: 0.5, toolCalls: 2 })
  })
})

describe('time zones and day buckets', () => {
  it('puts rollup cost in the local day of its hour (Los Angeles)', () => {
    session('a')
    hour('2026-10-30T06:00:00.000Z', 'a', { cost: 10 }) // 23:00 PDT Oct 29
    hour('2026-10-30T07:00:00.000Z', 'a', { cost: 20 }) // 00:00 PDT Oct 30
    const d = get('7d')
    expect(byStart(d).get('2026-10-29T07:00:00.000Z')).toBe(10)
    expect(byStart(d).get('2026-10-30T07:00:00.000Z')).toBe(20)
    expect(d.headline.spend.microUsd).toBe(30)
  })

  it('buckets at Kolkata midnight (18:30Z)', () => {
    session('a')
    hour('2026-10-30T18:00:00.000Z', 'a', { cost: 10 }) // 23:30 IST Oct 30
    hour('2026-10-30T19:00:00.000Z', 'a', { cost: 20 }) // 00:30 IST Oct 31
    const d = get('7d', IN)
    expect(byStart(d).get('2026-10-29T18:30:00.000Z')).toBe(10)
    expect(byStart(d).get('2026-10-30T18:30:00.000Z')).toBe(20)
    expect(d.range.fromIso).toBe('2026-10-25T18:30:00.000Z')
  })

  it('hourly points equal the rollup cost and daily points add up to the headline', () => {
    session('a')
    hour('2026-10-31T08:00:00.000Z', 'a', { cost: 11 })
    hour('2026-10-31T09:00:00.000Z', 'a', { cost: 22 })
    const h = get('today')
    expect(byStart(h).get('2026-10-31T08:00:00.000Z')).toBe(11)
    expect(byStart(h).get('2026-10-31T09:00:00.000Z')).toBe(22)
    hour('2026-10-28T10:00:00.000Z', 'a', { cost: 300 })
    hour('2026-10-29T10:00:00.000Z', 'a', { cost: 400 })
    const d = get('7d')
    expect(d.points.reduce((t, p) => t + (p.microUsd ?? 0), 0)).toBe(733)
    expect(d.headline.spend.microUsd).toBe(733)
  })

  it('handles the DST change day in Los Angeles (Nov 1 2026 fall back)', () => {
    session('a')
    const d = get('7d', LA, new Date('2026-11-02T20:00:00.000Z'))
    expect(d.points.map((p) => p.bucketStart)).toContain('2026-11-01T07:00:00.000Z')
    expect(d.points.map((p) => p.bucketStart)).toContain('2026-11-02T08:00:00.000Z')
  })
})

describe('nulls and unpriced usage', () => {
  it('buckets without cost are null, never zero', () => {
    session('a')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 50 })
    const d = get('7d')
    expect(d.points.filter((p) => p.microUsd === 0)).toHaveLength(0)
    expect(d.points.filter((p) => p.microUsd === null)).toHaveLength(6)
  })

  it('a model with no priced usage has null cost; the headline excludes it', () => {
    session('a')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 40 })
    hour('2026-10-31T10:00:00.000Z', 'a', { model: 'mystery-1', reqs: 3, unpriced: 3 })
    const d = get('7d')
    expect(d.byModel).toEqual([
      expect.objectContaining({ model: SONNET, microUsd: 40, label: 'estimated' }),
      expect.objectContaining({ model: 'mystery-1', microUsd: null, requests: 3 })
    ])
    expect(d.headline.spend).toMatchObject({ microUsd: 40, label: 'estimated', unpricedCount: 3 })
  })

  it('a session with no cost-state record still shows its derived cost', () => {
    session('a', { start: '2026-10-31T10:00:00.000Z' })
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 250 })
    const d = get('7d')
    expect(d.headline.spend).toMatchObject({ microUsd: 250, sessionCount: 1 })
  })

  it('an unpriced-only range gives null with reason unpriced', () => {
    session('a', { start: '2026-10-31T10:00:00.000Z' })
    hour('2026-10-31T10:00:00.000Z', 'a', { unpriced: 1 })
    const d = get('7d')
    expect(d.headline.spend).toMatchObject({
      microUsd: null,
      label: 'estimated',
      sessionCount: 0,
      unpricedCount: 1,
      reason: 'unpriced'
    })
    expect(d.headline.sessions.value).toBe(1)
  })

  it('sums unpriced and incomplete counts separately and counts only sessions with a priced cost', () => {
    session('a')
    session('b')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 10, incomplete: 2, unpriced: 1 })
    hour('2026-10-31T11:00:00.000Z', 'b', { unpriced: 4 })
    hour('2026-10-31T11:00:00.000Z', 'a', { model: 'm2', cost: 5, incomplete: 1 })
    const d = get('7d')
    expect(d.headline.spend).toMatchObject({
      microUsd: 15,
      sessionCount: 1,
      unpricedCount: 5,
      incompleteCount: 3
    })
    expect(d.headline.spend).not.toHaveProperty('fallbackCount')
  })

  it('an incomplete-only range gives null with reason incomplete, per row too', () => {
    session('a')
    hour('2026-10-31T10:00:00.000Z', 'a', { incomplete: 2 })
    const d = get('7d')
    expect(d.headline.spend).toMatchObject({
      microUsd: null,
      unpricedCount: 0,
      incompleteCount: 2,
      reason: 'incomplete'
    })
    expect(d.byModel[0]).toMatchObject({ microUsd: null, reason: 'incomplete' })
  })

  it('usage that was never priced (no price list) gives reason pricing_unavailable', () => {
    session('a')
    hour('2026-10-31T10:00:00.000Z', 'a')
    const d = get('7d')
    expect(d.headline.spend).toMatchObject({
      microUsd: null,
      unpricedCount: 0,
      incompleteCount: 0,
      reason: 'pricing_unavailable'
    })
    expect(d.byModel[0]).toMatchObject({ microUsd: null, reason: 'pricing_unavailable' })
  })

  it('each model row carries its own reason; priced rows have none', () => {
    session('a')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 40 })
    hour('2026-10-31T10:00:00.000Z', 'a', { model: 'mystery-1', unpriced: 1 })
    const rows = new Map(get('7d').byModel.map((r) => [r.model, r]))
    expect(rows.get(SONNET)).not.toHaveProperty('reason')
    expect(rows.get('mystery-1')).toMatchObject({ reason: 'unpriced' })
  })

  it('empty database returns nulls with reasons, not zeros', () => {
    for (const r of ['today', '7d', '30d', 'all'] as const) {
      const d = get(r)
      expect(d.headline.spend).toEqual({
        microUsd: null,
        label: 'estimated',
        sessionCount: 0,
        unpricedCount: 0,
        incompleteCount: 0,
        reason: 'no_usage'
      })
      expect(d.headline.toolErrorRate).toMatchObject({
        value: null,
        reason: 'no_tool_calls',
        toolCalls: 0
      })
      expect(d.points.every((p) => p.microUsd === null)).toBe(true)
      expect(d.tokenMix.every((t) => t.tokens === null)).toBe(true)
      expect(d.byProject).toEqual([])
      expect(d.byModel).toEqual([])
      expect(d).not.toHaveProperty('recentSessions')
    }
    expect(get('all').points).toEqual([])
  })
})

describe('projects', () => {
  it('top 8 plus Other, using last path segment only', () => {
    for (let i = 1; i <= 10; i++) {
      session(`s${i}`, { cwd: `/Users/secret/work/p${i}` })
      hour('2026-10-31T10:00:00.000Z', `s${i}`, { cost: i * 10 })
    }
    const d = get('7d')
    expect(d.byProject).toHaveLength(9)
    expect(d.byProject[0]).toMatchObject({ name: 'p10', microUsd: 100, label: 'estimated' })
    expect(d.byProject[8]).toMatchObject({ name: 'Other', microUsd: 30 })
    expect(d.byProject.reduce((a, p) => a + p.share, 0)).toBeCloseTo(1)
    expect(JSON.stringify(d)).not.toContain('secret')
    expect(d.headline.projects.value).toBe(10)
    expect(projectName('C:\\Users\\x\\app')).toBe('app')
    expect(projectName(null)).toBe('Unknown')
  })

  const label = (id: string, name: string): void => {
    db.prepare('INSERT OR IGNORE INTO projects (name) VALUES (?)').run(name)
    db.prepare(
      `INSERT INTO session_labels (session_id, project_id)
       SELECT ?, project_id FROM projects WHERE name = ? COLLATE NOCASE`
    ).run(id, name)
  }
  const spend = (d: ReturnType<typeof get>) => d.byProject.map((p) => [p.name, p.microUsd])

  it('groups by Project label: two folders with one label are one row', () => {
    session('a', { cwd: '/w/one' })
    session('b', { cwd: '/w/two' })
    label('a', 'App')
    label('b', 'App')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 30 })
    hour('2026-10-31T10:00:00.000Z', 'b', { cost: 12 })
    const d = get('7d')
    expect(spend(d)).toEqual([['App', 42]])
    expect(d.headline.projects.value).toBe(1)
  })

  it('shows a renamed project under its new name', () => {
    session('a', { cwd: '/w/one' })
    label('a', 'one')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 30 })
    db.prepare("UPDATE projects SET name = 'Renamed' WHERE name = 'one'").run()
    expect(spend(get('7d'))).toEqual([['Renamed', 30]])
  })

  it('counts a session moved to another project there, splitting its folder', () => {
    session('a', { cwd: '/w/one' })
    session('b', { cwd: '/w/one' })
    label('a', 'one')
    label('b', 'Other work')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 30 })
    hour('2026-10-31T10:00:00.000Z', 'b', { cost: 20 })
    expect(spend(get('7d'))).toEqual([
      ['one', 30],
      ['Other work', 20]
    ])
  })

  it('merges a labelled and an unlabelled spelling ignoring case, keeping the label', () => {
    session('a', { cwd: '/w/proj-a' })
    session('b', { cwd: '/x/Proj-A' })
    label('b', 'Proj-A')
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 5 })
    hour('2026-10-31T10:00:00.000Z', 'b', { cost: 7 })
    expect(spend(get('7d'))).toEqual([['Proj-A', 12]])
  })

  it('counts Unknown and unpriced-only projects in the headline; unpriced-only has no row', () => {
    db.prepare(`INSERT INTO sessions (session_id, cwd, source_path) VALUES ('a', NULL, 'p')`).run()
    session('b', { cwd: '/w/unpriced' })
    session('c', { cwd: '/w/priced' })
    hour('2026-10-31T10:00:00.000Z', 'a', { cost: 3 })
    hour('2026-10-31T10:00:00.000Z', 'b', { cost: null, unpriced: 1 })
    hour('2026-10-31T10:00:00.000Z', 'c', { cost: 9 })
    const d = get('7d')
    expect(d.headline.projects.value).toBe(3)
    expect(spend(d)).toEqual([
      ['priced', 9],
      ['Unknown', 3]
    ])
  })
})

describe('tool errors', () => {
  it('tool error rate counts only calls with a known result', () => {
    session('a', { start: '2026-10-31T01:00:00.000Z' })
    db.prepare(
      `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES ('m', 'a', '2026-10-31T01:00:00.000Z')`
    ).run()
    const ins = db.prepare(
      `INSERT INTO tool_events (tool_use_id, message_id, session_id, tool_name, occurred_at, is_error)
       VALUES (?, 'm', 'a', 'Bash', '2026-10-31T01:00:00.000Z', ?)`
    )
    ins.run('t1', 1)
    ins.run('t2', 0)
    ins.run('t3', 0)
    ins.run('t4', null)
    const d = get('7d')
    expect(d.headline.toolErrorRate).toMatchObject({ value: 1 / 3, toolCalls: 3 })
  })
})

describe('validation and settings', () => {
  it('rejects invalid ranges', () => {
    for (const bad of [
      undefined,
      null,
      'today',
      {},
      { range: '1y' },
      { range: 7 },
      { range: "all'; --" },
      { range: 'custom' },
      { range: 'custom', from: '2026-10-01' },
      { range: 'custom', from: 20261001, to: 20261002 },
      { range: 'custom', from: '2026-1-01', to: '2026-10-02' },
      { range: 'custom', from: '2026-13-01', to: '2026-13-02' },
      { range: 'custom', from: '2026-02-30', to: '2026-03-01' },
      { range: 'custom', from: '2026-10-05', to: '2026-10-01' },
      { range: 'custom', from: '2999-01-01', to: '2999-01-02' },
      { range: 'custom', from: "2026-10-01'; --", to: '2026-10-02' },
      { range: 'custom', from: '2026-10-01T00:00:00Z', to: '2026-10-02' }
    ]) {
      expect(parseDashboardRequest(bad)).toBeNull()
      expect(() => getDashboard(bad, db, granted(), costState('current'))).toThrow()
    }
    const ok = getDashboard({ range: '7d' }, db, granted(), costState('current'))
    expect(ok.ok && ok.data.range.id).toBe('7d')
    const c = getDashboard(custom('2026-10-01', '2026-10-02'), db, granted(), costState('current'))
    expect(c.ok && c.data.range.id).toBe('custom')
  })

  it('reports costsStale from the pricing service, checking for stored messages', () => {
    const seen: boolean[] = []
    const svc = (state: 'current' | 'stale') => ({
      costState: (has: boolean) => {
        seen.push(has)
        return state
      }
    })
    const stale = getDashboard({ range: '7d' }, db, granted(), svc('stale'))
    expect(stale.ok && stale.data.costsStale).toBe(true)
    session('a')
    db.prepare(
      `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES ('m', 'a', '2026-10-31T01:00:00.000Z')`
    ).run()
    const cur = getDashboard({ range: '7d' }, db, granted(), svc('current'))
    expect(cur.ok && cur.data.costsStale).toBe(false)
    expect(seen).toEqual([false, true])
  })

  it('gating: only granted returns data, in each of the 4 consent states', () => {
    const results = (['not_granted', 'granted', 'revoked', 'outdated'] as const).map((status) => ({
      status,
      r: getDashboard({ range: '7d' }, db, withStatus(status), costState('current'))
    }))
    for (const { status, r } of results) {
      if (status === 'granted') expect(r.ok).toBe(true)
      else expect(r).toEqual({ ok: false, error: 'no_consent' })
    }
  })

  it('lastSyncedAt round trips and is absent in old files', () => {
    const f = getSettingsPath(dir)
    const s = createSettingsStore(f)
    expect(s.getLastSyncedAt()).toBeNull()
    s.setLastSyncedAt('2026-10-31T01:02:03.000Z')
    expect(createSettingsStore(f).getLastSyncedAt()).toBe('2026-10-31T01:02:03.000Z')
    s.grantConsent()
    expect(createSettingsStore(f).getLastSyncedAt()).toBe('2026-10-31T01:02:03.000Z')
  })
})

describe('model and token detail', () => {
  it('per-model cost, sessions, average per session and token counts', () => {
    session('a')
    session('b')
    hour('2026-10-31T10:00:00.000Z', 'a', { reqs: 2, cost: 150 })
    hour('2026-10-31T11:00:00.000Z', 'a', { cost: 50 })
    hour('2026-10-31T10:00:00.000Z', 'b', { cost: 100 })
    hour('2026-10-31T10:00:00.000Z', 'b', { model: 'mystery-1' })
    const d = get('7d')
    const sonnet = d.byModel.find((m) => m.model === SONNET)!
    expect(sonnet).toMatchObject({ microUsd: 300, sessions: 2, avgMicroUsdPerSession: 150 })
    expect(sonnet.tokens).toEqual({ input: 30, output: 15, cache_read: 3, cache_creation: 0 })
    const mystery = d.byModel.find((m) => m.model === 'mystery-1')!
    expect(mystery).toMatchObject({ microUsd: null, sessions: 1, avgMicroUsdPerSession: null })
  })

  it('token mix carries counts only, from the rollup', () => {
    session('a')
    hour('2026-10-31T10:00:00.000Z', 'a')
    hour('2026-10-31T11:00:00.000Z', 'a')
    expect(get('7d').tokenMix).toEqual([
      { kind: 'input', tokens: 20, label: 'measured' },
      { kind: 'output', tokens: 10, label: 'measured' },
      { kind: 'cache_creation', tokens: 0, label: 'measured' },
      { kind: 'cache_read', tokens: 2, label: 'measured' }
    ])
  })
})
