import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getProjectDetail, projectDetail } from '../../../../src/main/domains/projects/detail'
import { listProjects } from '../../../../src/main/domains/projects/list'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import type {
  ConsentState,
  DashboardRangeId,
  DashboardSelection,
  ProjectDetail
} from '../../../../src/shared/ipc-contract'
import { call, derive, response, run, session } from './detail-fixture'

const LA = 'America/Los_Angeles'
const IN = 'Asia/Kolkata'
const NOW = new Date('2026-10-31T20:00:00.000Z') // 13:00 PDT

const withStatus = (status: ConsentState['status']) =>
  ({
    getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
  }) as unknown as SettingsStore
const GRANTED = withStatus('granted')

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-project-detail-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

type Sel = DashboardRangeId | DashboardSelection
const sel = (r: Sel): DashboardSelection => (typeof r === 'string' ? { range: r } : r)
const custom = (from: string, to: string): DashboardSelection => ({ range: 'custom', from, to })
const detail = (project: string, r: Sel = '7d', tz = LA, now = NOW): ProjectDetail | null =>
  projectDetail(db, sel(r), project, { now: () => now, timeZone: tz })
const must = (project: string, r: Sel = '7d', tz = LA, now = NOW): ProjectDetail => {
  const d = detail(project, r, tz, now)
  if (d === null) throw new Error(`no project ${project}`)
  return d
}
const head = (project: string, r: Sel = '7d', tz = LA, now = NOW) => {
  const h = must(project, r, tz, now).headline
  if (h === null) throw new Error('no headline')
  return h
}

// Oct 30 in LA (PDT, UTC−7): 10:00 PDT = 17:00Z.
const OCT30 = (h: number, m = 0): string =>
  `2026-10-30T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`

describe('getProjectDetail gate and validation', () => {
  it('refuses without consent before reading the input', () => {
    expect(getProjectDetail('garbage', db, withStatus('revoked'))).toEqual({
      ok: false,
      error: 'no_consent'
    })
  })

  it('throws on invalid input and an empty project', () => {
    expect(() => getProjectDetail({ selection: { range: '7d' } }, db, GRANTED)).toThrow(
      'Invalid projects request'
    )
    expect(() =>
      getProjectDetail({ selection: { range: '7d' }, project: '' }, db, GRANTED)
    ).toThrow('Invalid projects request')
    expect(() =>
      getProjectDetail(
        { selection: { range: 'custom', from: '2999-01-01', to: '2999-01-02' }, project: 'A' },
        db,
        GRANTED
      )
    ).toThrow('Invalid projects request')
  })
})

describe('not_found (PD7)', () => {
  beforeEach(() => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', OCT30(17))
    derive(db)
  })

  it('is not_found for a name no project has, and matches names ignoring case', () => {
    expect(getProjectDetail({ selection: { range: '7d' }, project: 'Nope' }, db, GRANTED)).toEqual({
      ok: false,
      error: 'not_found'
    })
    const r = getProjectDetail({ selection: { range: '7d' }, project: 'app' }, db, GRANTED)
    expect(r.ok && r.data.name).toBe('App')
  })

  it('is not_found after a rename; the new name has the same figures', () => {
    const before = must('App')
    db.prepare("UPDATE projects SET name = 'Web' WHERE name = 'App'").run()
    expect(detail('App')).toBeNull()
    const after = must('Web')
    expect(after.headline).toEqual(before.headline)
    expect(after.name).toBe('Web')
  })

  it('is not_found after a delete (sessions moved to another project)', () => {
    session(db, 'b', { project: 'Other' })
    const other = (
      db.prepare("SELECT project_id FROM projects WHERE name = 'Other'").get() as {
        project_id: number
      }
    ).project_id
    db.prepare('UPDATE session_labels SET project_id = ?').run(other)
    db.prepare("DELETE FROM projects WHERE name = 'App'").run()
    expect(detail('App')).toBeNull()
    expect(must('Other').headline?.sessions).toBe(1)
  })

  it('finds a folder-fallback project and an unused kept project (dashes, empty sections)', () => {
    session(db, 'u', { cwd: '/home/x/Tool' })
    response(db, 'u', OCT30(18))
    derive(db)
    expect(must('tool').name).toBe('Tool')
    expect(must('tool').headline?.sessions).toBe(1)

    db.prepare("INSERT INTO projects (name, kept) VALUES ('Spare', 1)").run()
    const spare = must('Spare')
    expect(spare.kind).toBe('unused')
    expect(spare.headline).toBeNull()
    expect(spare.firstActivity).toBeNull()
    expect(spare.lastActivity).toBeNull()
    expect(spare.sessions).toEqual([])
    expect(spare.byTask).toEqual([])
    expect(spare.skills).toEqual([])
    expect(spare.costSeries.models).toEqual([])
    expect(spare.costSeries.buckets).toHaveLength(7)
    expect(spare.costSeries.buckets.every((b) => b.microUsd === null)).toBe(true)
  })
})

describe('headline equals the list row', () => {
  beforeEach(() => {
    // "App" label plus an unlabelled folder "app" (merged ignoring case, OD5) and another project.
    session(db, 'a1', { project: 'App', rating: 4 })
    session(db, 'a2', { project: 'App', rating: 2 })
    session(db, 'a3', { cwd: '/w/app' })
    session(db, 'b1', { project: 'Other' })
    response(db, 'a1', '2026-10-31T10:00:00.000Z', { cost: 500 })
    response(db, 'a1', '2026-10-28T10:00:00.000Z', { cost: 300 })
    response(db, 'a2', '2026-10-20T10:00:00.000Z', { cost: 200, model: 'claude-opus-5-5' })
    response(db, 'a2', '2026-10-10T10:00:00.000Z', { cost: 150 })
    response(db, 'a3', '2026-10-29T03:00:00.000Z', { cost: null })
    response(db, 'b1', '2026-10-29T10:00:00.000Z', { cost: 999 })
    derive(db)
  })

  for (const r of ['today', '7d', '30d', 'all', custom('2026-10-15', '2026-10-29')] as Sel[]) {
    it(`matches for ${typeof r === 'string' ? r : 'custom'}`, () => {
      const list = listProjects(db, sel(r), { now: () => NOW, timeZone: LA })
      const row = list.rows.find((x) => x.name === 'App')
      const d = must('App', r)
      expect(d.lastActivity).toBe(row?.lastActivity)
      if (row?.cost === null) {
        expect(d.headline).toBeNull()
        return
      }
      const h = d.headline
      expect(h?.cost).toEqual(row?.cost)
      expect(h?.change).toEqual(row?.change)
      expect(h?.tokens.total).toBe(row?.tokens)
      expect(h?.sessions).toBe(row?.sessions)
      expect(h?.activeDays).toBe(row?.activeDays)
      expect(h?.rating).toEqual(row?.rating)
    })
  }

  it('reports first and last activity whatever the range', () => {
    const d = must('App', 'today')
    expect(d.firstActivity).toBe('2026-10-10T10:00:00.000Z')
    expect(d.lastActivity).toBe('2026-10-31T10:00:00.000Z')
  })
})

describe('headline figures', () => {
  it('sums tokens by kind; total is null when a kind is unknown everywhere (OD6)', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', OCT30(17), { tin: 1, tout: 2, tcr: 3, tcc: 4 })
    response(db, 'a', OCT30(18), { tin: 10, tout: 20, tcr: 30, tcc: 40 })
    derive(db)
    expect(head('App').tokens).toEqual({
      input: 11,
      output: 22,
      cacheRead: 33,
      cacheWrite: 44,
      total: 110
    })
    db.prepare('UPDATE usage_rollup SET input_tokens = NULL').run()
    expect(head('App').tokens).toMatchObject({ input: null, total: null })
  })

  it('cache hit rate is read ÷ (input + read + write), null when tokens are null or sum to 0', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', OCT30(17), { tin: 20, tcr: 60, tcc: 20 })
    derive(db)
    expect(head('App').cacheHitRate).toBeCloseTo(0.6)
    expect(must('App').byModel[0]?.cacheHitRate).toBeCloseTo(0.6)
    db.prepare('UPDATE usage_rollup SET input_tokens = NULL').run()
    expect(head('App').cacheHitRate).toBeNull()
    expect(must('App').byModel[0]?.cacheHitRate).toBeNull()
    db.prepare(
      'UPDATE usage_rollup SET input_tokens = 0, cache_read_tokens = 0, cache_creation_tokens = 0'
    ).run()
    expect(head('App').cacheHitRate).toBeNull()
  })

  it('average cost per session is rounded, and null when the cost is null', () => {
    session(db, 'a', { project: 'App' })
    session(db, 'b', { project: 'App' })
    session(db, 'c', { project: 'App' })
    response(db, 'a', OCT30(17), { cost: 100 })
    response(db, 'b', OCT30(17), { cost: 100 })
    response(db, 'c', OCT30(17), { cost: 101 })
    derive(db)
    expect(head('App').avgCostPerSession).toBe(100)
    db.prepare('UPDATE usage_rollup SET cost_micro_usd = NULL, unpriced_count = 1').run()
    expect(head('App').avgCostPerSession).toBeNull()
    expect(head('App').cost).toMatchObject({ microUsd: null, reason: 'unpriced' })
  })

  it('error rate counts known outcomes in range for this project only (PD11)', () => {
    session(db, 'a', { project: 'App' })
    session(db, 'b', { project: 'Other' })
    const m = response(db, 'a', OCT30(17))
    const o = response(db, 'b', OCT30(17))
    call(db, 'a', m, { error: 1, at: OCT30(17, 1) })
    call(db, 'a', m, { error: 0, at: OCT30(17, 2) })
    call(db, 'a', m, { error: 0, at: OCT30(17, 3) })
    call(db, 'a', m, { error: 0, at: OCT30(17, 4) })
    call(db, 'a', m, { error: null, at: OCT30(17, 5) }) // unknown outcome
    call(db, 'a', m, { error: 1, at: '2026-10-01T00:00:00.000Z' }) // before the range
    call(db, 'b', o, { error: 1, at: OCT30(17, 1) }) // other project
    derive(db)
    expect(head('App').errorRate).toEqual({ value: 0.25, toolCalls: 4, errored: 1 })
    expect(head('Other').errorRate).toEqual({ value: 1, toolCalls: 1, errored: 1 })
  })

  it('error rate is null with no_tool_calls when there is none', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', OCT30(17))
    derive(db)
    expect(head('App').errorRate).toEqual({
      value: null,
      toolCalls: 0,
      errored: 0,
      reason: 'no_tool_calls'
    })
  })
})

describe('cost per active hour and per 100 lines (PD12)', () => {
  it('uses sessions started in the range with their whole cost; leaves out missing measures', () => {
    // Started in range, 1.5 h of API time, 200 lines, 3 000 000 µ$ (one response in range, one before).
    session(db, 'a', {
      project: 'App',
      startedAt: OCT30(17),
      apiMs: 5_400_000,
      linesAdded: 50,
      linesRemoved: 150
    })
    response(db, 'a', OCT30(17), { cost: 2_000_000 })
    response(db, 'a', OCT30(18), { cost: 1_000_000 })
    // Started before the range (usage in it): left out.
    session(db, 'b', {
      project: 'App',
      startedAt: '2026-10-01T10:00:00.000Z',
      apiMs: 3_600_000,
      linesAdded: 10,
      linesRemoved: 10
    })
    response(db, 'b', OCT30(19), { cost: 7 })
    // Started in range without the measures: left out.
    session(db, 'c', { project: 'App', startedAt: OCT30(20), linesAdded: 5 })
    response(db, 'c', OCT30(20), { cost: 9 })
    derive(db)
    const h = head('App')
    expect(h.costPerActiveHour).toEqual({ microUsd: 2_000_000, sessions: 1 })
    expect(h.costPer100Lines).toEqual({ microUsd: 1_500_000, sessions: 1 })
    // All history has no lower bound: b counts too.
    expect(head('App', 'all').costPerActiveHour).toEqual({
      microUsd: Math.round(3_000_007 / 2.5),
      sessions: 2
    })
  })

  it('is empty with no_measure when the measure sums to 0 or no session has it', () => {
    session(db, 'a', {
      project: 'App',
      startedAt: OCT30(17),
      apiMs: 0,
      linesAdded: 0,
      linesRemoved: 0
    })
    response(db, 'a', OCT30(17))
    derive(db)
    expect(head('App').costPerActiveHour).toEqual({
      microUsd: null,
      sessions: 1,
      reason: 'no_measure'
    })
    expect(head('App').costPer100Lines).toEqual({
      microUsd: null,
      sessions: 1,
      reason: 'no_measure'
    })
    db.prepare('UPDATE sessions SET measured_api_duration_ms = NULL').run()
    expect(head('App').costPerActiveHour).toEqual({
      microUsd: null,
      sessions: 0,
      reason: 'no_measure'
    })
  })
})

describe('cost series (PD3, local time)', () => {
  const series = (r: Sel, tz = LA) => must('App', r, tz).costSeries

  it('uses hourly buckets for today', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', '2026-10-31T10:30:00.000Z', { cost: 40 })
    response(db, 'a', '2026-10-31T10:45:00.000Z', { cost: 2, model: 'claude-opus-5-5' })
    derive(db)
    const s = series('today')
    expect(s.buckets).toHaveLength(14) // 07:00Z (local midnight) to 20:00Z
    expect(s.buckets[0]?.bucketStart).toBe('2026-10-31T07:00:00.000Z')
    const b = s.buckets.find((x) => x.bucketStart === '2026-10-31T10:00:00.000Z')
    expect(s.models).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5'])
    expect(b).toEqual({ bucketStart: '2026-10-31T10:00:00.000Z', microUsd: 42, byModel: [40, 2] })
    expect(s.buckets.filter((x) => x.microUsd !== null)).toHaveLength(1)
  })

  it('uses daily buckets at local midnight; a late-evening response lands on its local day', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', '2026-10-31T06:30:00.000Z', { cost: 7 }) // Oct 30, 23:30 PDT
    derive(db)
    const s = series('7d')
    expect(s.buckets).toHaveLength(7)
    expect(s.buckets[0]?.bucketStart).toBe('2026-10-25T07:00:00.000Z')
    expect(s.buckets.find((b) => b.microUsd !== null)?.bucketStart).toBe('2026-10-30T07:00:00.000Z')
  })

  it('follows the time zone: Kolkata days start at 18:30Z', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', '2026-10-30T18:15:00.000Z', { cost: 1 }) // hour 18:00Z = Oct 30 23:30 IST
    response(db, 'a', '2026-10-30T19:10:00.000Z', { cost: 2 }) // Oct 31 00:40 IST
    derive(db)
    const s = series('7d', IN)
    const byStart = Object.fromEntries(s.buckets.map((b) => [b.bucketStart, b.microUsd]))
    expect(byStart['2026-10-29T18:30:00.000Z']).toBe(1)
    expect(byStart['2026-10-30T18:30:00.000Z']).toBe(2)
  })

  it('uses weekly buckets at local week starts beyond 120 days, across DST', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', '2026-03-09T12:00:00.000Z', { cost: 11 }) // the week of the DST change
    response(db, 'a', '2026-07-01T12:00:00.000Z', { cost: 13 })
    derive(db)
    const d = must('App', custom('2026-02-01', '2026-10-31'))
    expect(d.range.granularity).toBe('week')
    const starts = d.costSeries.buckets.map((b) => Date.parse(b.bucketStart))
    for (const b of d.costSeries.buckets) {
      const local = new Date(b.bucketStart).toLocaleString('en-US', {
        timeZone: LA,
        hour: '2-digit',
        hourCycle: 'h23'
      })
      expect(local).toBe('00')
    }
    const holding = (iso: string) => {
      const t = Date.parse(iso)
      const i = starts.findIndex((st, k) => st <= t && (starts[k + 1] ?? Infinity) > t)
      return d.costSeries.buckets[i]?.microUsd
    }
    expect(holding('2026-03-09T12:00:00.000Z')).toBe(11)
    expect(holding('2026-07-01T12:00:00.000Z')).toBe(13)
    const sum = d.costSeries.buckets.reduce((a, b) => a + (b.microUsd ?? 0), 0)
    expect(sum).toBe(d.headline?.cost.microUsd)
  })

  it('splits each bucket by model, ordered by cost; unpriced models last and never in the sums', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', OCT30(17), { cost: 5, model: 'claude-haiku-5-5' })
    response(db, 'a', OCT30(18), { cost: 50, model: 'claude-opus-5-5' })
    response(db, 'a', OCT30(18), { cost: null, model: 'mystery-1' })
    derive(db)
    const s = series('7d')
    expect(s.models).toEqual(['claude-opus-5-5', 'claude-haiku-5-5', 'mystery-1'])
    const b = s.buckets.find((x) => x.microUsd !== null)
    expect(b?.byModel).toEqual([50, 5, null])
    expect(b?.microUsd).toBe(55)
  })
})

describe('cost by model', () => {
  it('gives cost, share, tokens, hit rate and effective $/M per model', () => {
    session(db, 'a', { project: 'App' })
    // opus: 300 µ$ over 100 tokens; sonnet: 100 µ$ over 1 000 tokens.
    response(db, 'a', OCT30(17), {
      cost: 300,
      model: 'claude-opus-5-5',
      tin: 50,
      tout: 10,
      tcr: 30,
      tcc: 10
    })
    response(db, 'a', OCT30(17), { cost: 100, tin: 100, tout: 100, tcr: 700, tcc: 100 })
    response(db, 'a', OCT30(17), { cost: null, model: 'mystery-1' })
    derive(db)
    const rows = must('App').byModel
    expect(rows.map((r) => r.model)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'mystery-1'])
    const [opus, sonnet, mystery] = rows
    expect(opus?.cost.microUsd).toBe(300)
    expect(opus?.share).toBeCloseTo(0.75)
    expect(sonnet?.share).toBeCloseTo(0.25)
    expect(opus?.tokens.total).toBe(100)
    expect(opus?.microUsdPerMTokens).toBe(3_000_000)
    expect(sonnet?.microUsdPerMTokens).toBe(100_000)
    expect(opus?.cacheHitRate).toBeCloseTo(30 / 90)
    expect(mystery?.cost).toMatchObject({ microUsd: null, reason: 'unpriced', unpricedCount: 1 })
    expect(mystery?.share).toBeNull()
    expect(mystery?.microUsdPerMTokens).toBeNull()
    // The project cost is partial (an unpriced response), with the reason.
    expect(head('App').cost).toMatchObject({ microUsd: 400, reason: 'unpriced' })
  })

  it('has no effective $/M when the tokens are unknown or 0', () => {
    session(db, 'a', { project: 'App' })
    response(db, 'a', OCT30(17), { tin: 0, tout: 0, tcr: 0, tcc: 0 })
    derive(db)
    expect(must('App').byModel[0]?.microUsdPerMTokens).toBeNull()
    db.prepare('UPDATE usage_rollup SET output_tokens = NULL').run()
    expect(must('App').byModel[0]?.microUsdPerMTokens).toBeNull()
  })
})

describe('breakdowns (PD10)', () => {
  beforeEach(() => {
    session(db, 'a', {
      project: 'App',
      task: 'Login',
      taskTypes: ['Feature', 'Bug fix'],
      tags: ['ui', 'api'],
      rating: 5
    })
    session(db, 'b', { project: 'App', task: 'Login', taskTypes: ['Feature'], rating: 3 })
    session(db, 'c', { project: 'App', task: 'Search', tags: ['api'] })
    session(db, 'd', { project: 'App' })
    response(db, 'a', OCT30(17), { cost: 400 })
    response(db, 'b', OCT30(17), { cost: 300 })
    response(db, 'c', OCT30(17), { cost: 200 })
    response(db, 'd', OCT30(17), { cost: 100 })
    derive(db)
  })

  const sum = (rows: ProjectDetail['byTask']) => ({
    sessions: rows.reduce((a, r) => a + r.sessions, 0),
    cost: rows.reduce((a, r) => a + (r.cost.microUsd ?? 0), 0),
    tokens: rows.reduce((a, r) => a + (r.tokens ?? 0), 0)
  })

  it('task rows add up to the project total, with a None row last', () => {
    const d = must('App')
    expect(d.byTask.map((r) => [r.name, r.sessions, r.cost.microUsd])).toEqual([
      ['Login', 2, 700],
      ['Search', 1, 200],
      [null, 1, 100]
    ])
    expect(sum(d.byTask)).toEqual({
      sessions: d.headline?.sessions,
      cost: d.headline?.cost.microUsd,
      tokens: d.headline?.tokens.total
    })
    expect(d.byTask[0]?.rating).toEqual({ avg: 4, rated: 2, of: 2 })
    expect(d.byTask[1]?.rating).toEqual({ avg: null, rated: 0, of: 1 })
  })

  it('task type and tag rows count a session in each value, so they can exceed the total', () => {
    const d = must('App')
    expect(d.byTaskType.map((r) => [r.name, r.sessions, r.cost.microUsd])).toEqual([
      ['Feature', 2, 700],
      ['Bug fix', 1, 400],
      [null, 2, 300]
    ])
    expect(d.byTag.map((r) => [r.name, r.sessions, r.cost.microUsd])).toEqual([
      ['api', 2, 600],
      ['ui', 1, 400],
      [null, 2, 400]
    ])
    expect(sum(d.byTaskType).cost).toBeGreaterThan(d.headline?.cost.microUsd ?? 0)
    expect(sum(d.byTag).sessions).toBeGreaterThan(d.headline?.sessions ?? 0)
  })

  it('has no None row when every session has a value', () => {
    db.prepare("DELETE FROM session_labels WHERE session_id IN ('c', 'd')").run()
    db.prepare("UPDATE sessions SET cwd = '/w/elsewhere' WHERE session_id IN ('c', 'd')").run()
    const d = must('App')
    expect(d.byTask.map((r) => r.name)).toEqual(['Login'])
    expect(d.byTaskType.map((r) => r.name)).toEqual(['Feature', 'Bug fix'])
    expect(d.byTag.map((r) => [r.name, r.sessions])).toEqual([
      ['api', 1],
      ['ui', 1],
      [null, 1] // b has no tag
    ])
  })
})

describe('sessions and top sessions', () => {
  it('counts only the in-range part of a session that crosses the range start (PD10)', () => {
    session(db, 'a', { project: 'App', task: 'T', startedAt: '2026-10-20T10:00:00.000Z' })
    response(db, 'a', '2026-10-20T10:00:00.000Z', { cost: 1000 }) // before the 7-day range
    response(db, 'a', OCT30(17), { cost: 10 })
    derive(db)
    const d = must('App')
    expect(d.sessions[0]?.cost.microUsd).toBe(10)
    expect(d.topSessions[0]?.cost.microUsd).toBe(10)
    expect(d.byTask[0]?.cost.microUsd).toBe(10)
    expect(d.headline?.cost.microUsd).toBe(10)
  })

  it('top 5: cost highest first, null cost last, ties newest first', () => {
    const costs: [string, number | null, string][] = [
      ['s1', 100, OCT30(1)],
      ['s2', 600, OCT30(2)],
      ['s3', null, OCT30(3)],
      ['s4', 300, OCT30(4)],
      ['s5', 300, OCT30(5)],
      ['s6', 50, OCT30(6)]
    ]
    for (const [id, cost, at] of costs) {
      session(db, id, { project: 'App', startedAt: at })
      response(db, id, OCT30(17), { cost })
    }
    derive(db)
    const d = must('App')
    expect(d.topSessions.map((r) => r.sessionId)).toEqual(['s2', 's5', 's4', 's1', 's6'])
    const all = must('App', 'all')
    expect(all.sessions).toHaveLength(6)
    db.prepare("DELETE FROM api_messages WHERE session_id IN ('s1', 's6')").run()
    derive(db)
    expect(must('App').topSessions.map((r) => r.sessionId)).toEqual(['s2', 's5', 's4', 's3'])
  })

  it('lists in-range sessions newest first with their labels and in-range figures', () => {
    session(db, 'old', {
      project: 'App',
      startedAt: OCT30(1),
      title: 'Imported',
      titleOverride: 'Mine',
      task: 'T',
      taskTypes: ['Feature'],
      tags: ['b', 'a'],
      rating: 4
    })
    session(db, 'new', { project: 'App', startedAt: OCT30(2), title: 'AI title' })
    session(db, 'none', { project: 'App' })
    session(db, 'out', { project: 'App', startedAt: OCT30(3) })
    response(db, 'old', OCT30(17), { cost: 5 })
    response(db, 'new', OCT30(17), { cost: 6, tin: null })
    response(db, 'none', OCT30(17), { cost: 7 })
    response(db, 'out', '2026-01-01T00:00:00.000Z', { cost: 8 })
    derive(db)
    const rows = must('App').sessions
    expect(rows.map((r) => r.sessionId)).toEqual(['new', 'old', 'none'])
    expect(rows[1]).toEqual({
      sessionId: 'old',
      title: 'Mine',
      startedAt: OCT30(1),
      task: 'T',
      taskTypes: ['Feature'],
      tags: ['a', 'b'],
      rating: 4,
      cost: { microUsd: 5, label: 'estimated', unpricedCount: 0, incompleteCount: 0 },
      tokens: 55,
      tokensByKind: { input: 10, output: 5, cacheRead: 30, cacheWrite: 10, total: 55 }
    })
    expect(rows[0]).toMatchObject({ title: 'AI title', tokens: null, task: null, tags: [] })
  })
})

describe('skills and subagents (PD13)', () => {
  beforeEach(() => {
    session(db, 'a', { project: 'App' })
    session(db, 'b', { project: 'App' })
    // a: a main-thread "review" response whose call carries a plugin prefix.
    const m1 = response(db, 'a', OCT30(17), { skill: 'review', cost: 100 })
    call(db, 'a', m1, { skill: 'plugin:review' })
    // a: a run started by an out-of-range "deploy" response; its in-range response inherits "deploy".
    const p0 = response(db, 'a', '2026-10-01T10:00:00.000Z', { skill: 'deploy', cost: 1000 })
    call(db, 'a', p0, { name: 'Agent', id: 'tAgent' })
    run(db, 'a', 'ag1', 'Explore', 'tAgent')
    response(db, 'a', OCT30(18), { agent: 'ag1', cost: 50 })
    // a: a called skill with no attributed response.
    const m3 = response(db, 'a', OCT30(19), { cost: 7 })
    call(db, 'a', m3, { skill: 'lint' })
    // a: a run whose responses are all before the range, and a run with no type.
    run(db, 'a', 'ag2', 'Plan', null)
    response(db, 'a', '2026-10-02T10:00:00.000Z', { agent: 'ag2' })
    run(db, 'a', 'ag3', null, null)
    response(db, 'a', OCT30(20), { agent: 'ag3', cost: 1 })
    // b: "review" again.
    const m4 = response(db, 'b', OCT30(17), { skill: 'review', cost: 30 })
    call(db, 'b', m4, { skill: 'review' })
    derive(db)
  })

  it('groups skills across sessions with uses, sessions and attributed in-range cost', () => {
    const skills = must('App').skills
    expect(skills).toEqual([
      {
        skill: 'review',
        uses: 2,
        sessions: 2,
        cost: { value: 130, label: 'estimated' }
      },
      {
        skill: 'lint',
        uses: 1,
        sessions: 1,
        cost: { value: null, label: 'estimated', reason: 'no_responses' }
      },
      { skill: 'deploy', uses: 0, sessions: 1, cost: { value: 50, label: 'estimated' } }
    ])
  })

  it('counts the whole history in All history (the parent call is then in range)', () => {
    const deploy = must('App', 'all').skills.find((s) => s.skill === 'deploy')
    expect(deploy).toMatchObject({ uses: 0, cost: { value: 1050 } })
  })

  it('counts subagent runs by type when they have a response in the range', () => {
    expect(must('App').subagents).toEqual([
      { type: 'Explore', runs: 1 },
      { type: null, runs: 1 }
    ])
    expect(must('App', 'all').subagents).toEqual([
      { type: 'Explore', runs: 1 },
      { type: 'Plan', runs: 1 },
      { type: null, runs: 1 }
    ])
  })

  it('keeps the top 5 by uses, then cost, then name', () => {
    session(db, 'c', { project: 'App' })
    for (const [i, name] of ['s1', 's2', 's3', 's4'].entries()) {
      const m = response(db, 'c', OCT30(10 + i), { skill: name, cost: 100 + i })
      call(db, 'c', m, { skill: name })
    }
    derive(db)
    expect(must('App').skills.map((s) => s.skill)).toEqual(['review', 's4', 's3', 's2', 's1'])
  })
})

describe('privacy', () => {
  it('returns no conversation or path text, only titles and label names', () => {
    session(db, 'a', {
      project: 'App',
      cwd: '/Users/SECRET_user/app',
      title: 'Visible title',
      gitBranch: 'SECRET_branch',
      note: 'SECRET_note',
      task: 'Task',
      taskTypes: ['Type'],
      tags: ['Tag'],
      startedAt: OCT30(17)
    })
    session(db, 'u', { cwd: '/Users/SECRET_user/tool' })
    const m = response(db, 'a', OCT30(17), { skill: 'review' })
    call(db, 'a', m, { skill: 'review', fileHash: 'SECRET_hash', at: OCT30(17) })
    const t = call(db, 'a', m, { name: 'Agent', id: 'SECRET_tool' })
    run(db, 'a', 'SECRET_agent', 'Explore', t)
    response(db, 'a', OCT30(18), { agent: 'SECRET_agent' })
    db.prepare(
      "INSERT INTO turns (turn_id, session_id, prompted_at, git_branch) VALUES ('SECRET_turn', 'a', ?, 'SECRET_b')"
    ).run(OCT30(17))
    derive(db)
    for (const r of ['7d', 'all'] as Sel[]) {
      const json = JSON.stringify(
        getProjectDetail({ selection: sel(r), project: 'App' }, db, GRANTED, {
          now: () => NOW,
          timeZone: LA
        })
      )
      expect(json).not.toContain('SECRET_')
      expect(json).toContain('Visible title')
    }
    const json = JSON.stringify(must('tool'))
    expect(json).not.toContain('SECRET_')
  })
})
