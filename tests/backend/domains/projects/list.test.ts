import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDashboardData } from '../../../../src/main/domains/dashboard/dashboard'
import { getProjectList, listProjects } from '../../../../src/main/domains/projects/list'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import type { ProjectRow } from '../../../../src/shared/contract/projects'
import type {
  ConsentState,
  DashboardRangeId,
  DashboardSelection
} from '../../../../src/shared/ipc-contract'

const LA = 'America/Los_Angeles'
const IN = 'Asia/Kolkata'
const NOW = new Date('2026-10-31T20:00:00.000Z') // 13:00 PDT
const NOWISO = NOW.toISOString()
const at = (d: Date) => () => d

const withStatus = (status: ConsentState['status']) =>
  ({
    getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
  }) as unknown as SettingsStore

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-projects-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function session(id: string, cwd: string | null = `/w/${id}`, endedAt: string | null = null): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, ended_at, source_path) VALUES (?, ?, ?, 'p')`
  ).run(id, cwd, endedAt)
}
function projectId(name: string, kept = 0): number {
  db.prepare('INSERT OR IGNORE INTO projects (name, kept) VALUES (?, ?)').run(name, kept)
  return (
    db.prepare('SELECT project_id FROM projects WHERE name = ? COLLATE NOCASE').get(name) as {
      project_id: number
    }
  ).project_id
}
function label(id: string, name: string, rating: number | null = null): void {
  db.prepare('INSERT INTO session_labels (session_id, project_id, rating) VALUES (?, ?, ?)').run(
    id,
    projectId(name),
    rating
  )
}
function hour(
  h: string,
  id: string,
  o: {
    model?: string
    cost?: number | null
    tin?: number | null
    unpriced?: number
    incomplete?: number
  } = {}
): void {
  db.prepare(
    `INSERT INTO usage_rollup (hour_start, session_id, model_key, request_count, input_tokens, output_tokens,
       cache_creation_tokens, cache_read_tokens, cost_micro_usd, unpriced_count, incomplete_count, computed_at)
     VALUES (?, ?, ?, 1, ?, 5, 0, 1, ?, ?, ?, ?)`
  ).run(
    h,
    id,
    o.model ?? 'claude-sonnet-5-5',
    o.tin === undefined ? 10 : o.tin,
    o.cost === undefined ? 100 : o.cost,
    o.unpriced ?? 0,
    o.incomplete ?? 0,
    NOWISO
  )
}

const list = (r: DashboardRangeId | DashboardSelection, tz = LA, now = NOW) =>
  listProjects(db, typeof r === 'string' ? { range: r } : r, { now: at(now), timeZone: tz })
const row = (rows: ProjectRow[], name: string): ProjectRow => {
  const r = rows.find((x) => x.name === name)
  if (!r) throw new Error(`no row ${name}`)
  return r
}
const one = (r: DashboardRangeId | DashboardSelection, name = 'App', tz = LA, now = NOW) =>
  row(list(r, tz, now).rows, name)
const custom = (from: string, to: string): DashboardSelection => ({ range: 'custom', from, to })

/** One labelled project "App" with a session per call. */
let n = 0
const app = (h: string, o: Parameters<typeof hour>[2] = {}): void => {
  const id = `s${n++}`
  session(id, '/w/app')
  label(id, 'App')
  hour(h, id, o)
}

describe('previous period', () => {
  // today = [Oct 31 07:00Z, 20:00Z]; previous = [Oct 30 17:59:59.999Z, Oct 31 07:00Z)
  it('today: usage just inside counts, one hour earlier does not, current never does', () => {
    app('2026-10-31T10:00:00.000Z', { cost: 125 })
    app('2026-10-30T18:00:00.000Z', { cost: 60 })
    app('2026-10-31T06:00:00.000Z', { cost: 40 })
    app('2026-10-30T17:00:00.000Z', { cost: 999 })
    expect(one('today').change).toEqual({ value: 0.25, previousMicroUsd: 100 })
  })

  // 7d = [Oct 25 07:00Z, now]; previous = [Oct 18 17:59:59.999Z, Oct 25 07:00Z)
  it('7d', () => {
    app('2026-10-28T10:00:00.000Z', { cost: 75 })
    app('2026-10-18T18:00:00.000Z', { cost: 100 })
    app('2026-10-18T17:00:00.000Z', { cost: 999 })
    expect(one('7d').change).toEqual({ value: -0.25, previousMicroUsd: 100 })
  })

  // 30d = [Oct 2 07:00Z, now]; previous = [Sep 2 17:59:59.999Z, Oct 2 07:00Z)
  it('30d', () => {
    app('2026-10-02T07:00:00.000Z', { cost: 200 })
    app('2026-10-02T06:00:00.000Z', { cost: 100 })
    app('2026-09-02T18:00:00.000Z', { cost: 100 })
    app('2026-09-02T17:00:00.000Z', { cost: 999 })
    expect(one('30d').change).toEqual({ value: 0, previousMicroUsd: 200 })
  })

  // Oct 20..22 = [Oct 20 07:00Z, Oct 23 06:59:59.999Z]; previous = [Oct 17 07:00Z, Oct 20 07:00Z)
  it('custom: exactly the previous whole days', () => {
    app('2026-10-21T10:00:00.000Z', { cost: 150 })
    app('2026-10-17T07:00:00.000Z', { cost: 100 })
    app('2026-10-17T06:00:00.000Z', { cost: 999 })
    app('2026-10-23T07:00:00.000Z', { cost: 999 })
    expect(one(custom('2026-10-20', '2026-10-22')).change).toEqual({
      value: 0.5,
      previousMicroUsd: 100
    })
  })

  it('All history has no previous period', () => {
    app('2026-10-21T10:00:00.000Z', { cost: 150 })
    expect(one('all').change).toEqual({ value: null, previousMicroUsd: null, reason: 'all_time' })
  })
})

describe('hidden change (PD4)', () => {
  it('no usage in the previous period', () => {
    app('2026-10-28T10:00:00.000Z')
    expect(one('7d').change).toEqual({
      value: null,
      previousMicroUsd: null,
      reason: 'no_previous'
    })
  })

  it('a previous cost of 0', () => {
    app('2026-10-28T10:00:00.000Z')
    app('2026-10-20T10:00:00.000Z', { cost: 0 })
    expect(one('7d').change).toEqual({ value: null, previousMicroUsd: 0, reason: 'no_previous' })
  })

  it('an unpriced message in the previous period', () => {
    app('2026-10-28T10:00:00.000Z')
    app('2026-10-20T10:00:00.000Z', { cost: 50, unpriced: 1 })
    expect(one('7d').change).toMatchObject({ value: null, reason: 'partial' })
  })

  it('an incomplete message in the current period', () => {
    app('2026-10-28T10:00:00.000Z', { incomplete: 1 })
    app('2026-10-20T10:00:00.000Z')
    expect(one('7d').change).toMatchObject({ value: null, reason: 'partial' })
  })

  it('a null current cost', () => {
    app('2026-10-28T10:00:00.000Z', { cost: null, unpriced: 2 })
    app('2026-10-20T10:00:00.000Z')
    expect(one('7d').change).toEqual({ value: null, previousMicroUsd: 100, reason: 'partial' })
  })
})

describe('cost reliability (PD5)', () => {
  it('priced plus unpriced is partial: a value with its reason and count', () => {
    app('2026-10-28T10:00:00.000Z', { cost: 100 })
    app('2026-10-28T11:00:00.000Z', { cost: null, unpriced: 1 })
    expect(one('7d').cost).toEqual({
      microUsd: 100,
      label: 'estimated',
      reason: 'unpriced',
      unpricedCount: 1,
      incompleteCount: 0
    })
  })

  it('incomplete only is null with reason incomplete, never 0', () => {
    app('2026-10-28T10:00:00.000Z', { cost: null, incomplete: 3 })
    expect(one('7d').cost).toMatchObject({
      microUsd: null,
      reason: 'incomplete',
      incompleteCount: 3
    })
  })

  it('never priced is null with reason pricing_unavailable', () => {
    app('2026-10-28T10:00:00.000Z', { cost: null })
    expect(one('7d').cost).toMatchObject({ microUsd: null, reason: 'pricing_unavailable' })
  })

  it('a fully priced cost has no reason', () => {
    app('2026-10-28T10:00:00.000Z', { cost: 7 })
    expect(one('7d').cost).toEqual({
      microUsd: 7,
      label: 'estimated',
      unpricedCount: 0,
      incompleteCount: 0
    })
  })
})

describe('rows without usage and kinds (PD6)', () => {
  it('a project with sessions but no usage in the range shows dashes and its last activity', () => {
    session('old', '/w/app', '2026-09-01T12:34:00.000Z')
    label('old', 'App', 5)
    hour('2026-09-01T12:00:00.000Z', 'old')
    expect(one('7d')).toEqual({
      name: 'App',
      kind: 'normal',
      cost: null,
      change: null,
      tokens: null,
      sessions: null,
      activeDays: null,
      lastActivity: '2026-09-01T12:34:00.000Z',
      rating: null
    })
  })

  it('a kept project with no sessions is unused, all null', () => {
    projectId('Spare', 1)
    expect(one('all', 'Spare')).toMatchObject({
      kind: 'unused',
      cost: null,
      sessions: null,
      lastActivity: null
    })
  })

  it('Unknown with a null-cwd session is unknown, labelled or not', () => {
    session('a', null)
    label('a', 'Unknown')
    hour('2026-10-28T10:00:00.000Z', 'a')
    expect(one('7d', 'Unknown').kind).toBe('unknown')
    db.prepare('DELETE FROM session_labels').run()
    db.prepare('DELETE FROM projects').run()
    expect(one('7d', 'Unknown').kind).toBe('unknown')
  })

  it('a project the user named Unknown with only real folders is normal', () => {
    session('a', '/w/real')
    label('a', 'Unknown')
    hour('2026-10-28T10:00:00.000Z', 'a')
    expect(one('7d', 'Unknown').kind).toBe('normal')
  })

  it('merges a labelled and an unlabelled spelling ignoring case, keeping the label', () => {
    session('a', '/w/Proj-A')
    label('a', 'Proj-A')
    session('b', '/x/proj-a')
    hour('2026-10-28T10:00:00.000Z', 'a', { cost: 1 })
    hour('2026-10-28T10:00:00.000Z', 'b', { cost: 2 })
    const rows = list('7d').rows
    expect(rows.map((r) => r.name)).toEqual(['Proj-A'])
    expect(rows[0]).toMatchObject({ sessions: 2, cost: { microUsd: 3 } })
  })
})

describe('active days', () => {
  it('counts local days across the DST change in Los Angeles', () => {
    const now = new Date('2026-11-05T20:00:00.000Z')
    app('2026-11-01T06:00:00.000Z') // Oct 31 23:00 PDT
    app('2026-11-01T07:00:00.000Z') // Nov 1 00:00 PDT
    app('2026-11-02T07:00:00.000Z') // Nov 1 23:00 PST
    expect(one('7d', 'App', LA, now).activeDays).toBe(2)
    app('2026-11-02T08:00:00.000Z') // Nov 2 00:00 PST
    expect(one('7d', 'App', LA, now).activeDays).toBe(3)
  })

  it('counts each local day once, at a half-hour offset (Kolkata)', () => {
    app('2026-10-28T18:00:00.000Z') // 23:30 IST
    app('2026-10-28T18:00:00.000Z', { model: 'claude-opus-5-5' })
    app('2026-10-28T19:00:00.000Z') // 00:30 IST next day
    expect(one('7d', 'App', IN).activeDays).toBe(2)
  })
})

describe('tokens and rating', () => {
  it('sums the four token kinds; null when a kind is unknown for the whole project', () => {
    app('2026-10-28T10:00:00.000Z') // 10 + 5 + 1 + 0
    app('2026-10-28T11:00:00.000Z')
    expect(one('7d').tokens).toBe(32)
    db.prepare('UPDATE usage_rollup SET input_tokens = NULL').run()
    expect(one('7d').tokens).toBeNull()
  })

  it('averages rated sessions only; none rated is null, not 0', () => {
    for (const [id, rating] of [
      ['a', 4],
      ['b', 2],
      ['c', null]
    ] as const) {
      session(id, '/w/app')
      label(id, 'App', rating)
      hour('2026-10-28T10:00:00.000Z', id)
    }
    expect(one('7d').rating).toEqual({ avg: 3, rated: 2, of: 3 })
    db.prepare('UPDATE session_labels SET rating = NULL').run()
    expect(one('7d').rating).toEqual({ avg: null, rated: 0, of: 3 })
  })
})

describe('equals the Overview', () => {
  const ranges: (DashboardRangeId | DashboardSelection)[] = [
    '7d',
    '30d',
    'all',
    custom('2026-10-01', '2026-10-31')
  ]
  it('list cost equals Overview byProject; sessions and tokens add up to its totals', () => {
    session('l', '/w/one')
    label('l', 'Labelled')
    hour('2026-10-28T10:00:00.000Z', 'l', { cost: 40 })
    hour('2026-10-10T10:00:00.000Z', 'l', { cost: 3 })
    session('r', '/w/two')
    label('r', 'Before')
    db.prepare("UPDATE projects SET name = 'After' WHERE name = 'Before'").run()
    hour('2026-10-29T10:00:00.000Z', 'r', { cost: 25 })
    session('u', '/w/unlabelled')
    hour('2026-10-30T10:00:00.000Z', 'u', { cost: 15, unpriced: 1 })
    session('x', '/w/unpriced')
    hour('2026-10-30T10:00:00.000Z', 'x', { cost: null, unpriced: 2 })
    session('n', null)
    hour('2026-09-20T10:00:00.000Z', 'n', { cost: 8 })
    for (const r of ranges) {
      const sel = typeof r === 'string' ? { range: r } : r
      const opts = { now: at(NOW), timeZone: LA }
      const d = getDashboardData(db, sel, opts)
      const page = listProjects(db, sel, opts)
      for (const share of d.byProject) {
        expect(
          row(page.rows, share.name).cost?.microUsd,
          `${JSON.stringify(r)} ${share.name}`
        ).toBe(share.microUsd)
      }
      const priced = page.rows.filter((x) => x.cost?.microUsd != null).map((x) => x.name)
      expect(priced.sort()).toEqual(d.byProject.map((x) => x.name).sort())
      expect(page.rows.reduce((a, x) => a + (x.sessions ?? 0), 0)).toBe(d.headline.sessions.value)
      expect(page.rows.filter((x) => x.sessions !== null)).toHaveLength(d.headline.projects.value)
      // The Overview has no per-project tokens; the list's tokens add up to its token mix.
      const mix = d.tokenMix.reduce((a, s) => a + (s.tokens ?? 0), 0)
      expect(d.tokenMix.every((s) => s.tokens !== null)).toBe(true)
      expect(mix).toBeGreaterThan(0)
      expect(page.rows.reduce((a, x) => a + (x.tokens ?? 0), 0)).toBe(mix)
      expect(page.range).toEqual(d.range)
    }
  })
})

describe('list page', () => {
  it('sorts cost highest first, then null cost, then no usage, then name', () => {
    for (const [id, cost] of [
      ['b', 5],
      ['a', 5],
      ['c', 9],
      ['d', null]
    ] as const) {
      session(id, `/w/${id}`)
      hour('2026-10-28T10:00:00.000Z', id, { cost })
    }
    session('e', '/w/e')
    projectId('Spare', 1)
    expect(list('7d').rows.map((r) => r.name)).toEqual(['c', 'a', 'b', 'd', 'e', 'Spare'])
  })

  it('hasSessions is false on an empty database, with only kept projects', () => {
    projectId('Spare', 1)
    const page = list('7d')
    expect(page.hasSessions).toBe(false)
    expect(page.rows.map((r) => r.name)).toEqual(['Spare'])
    session('a')
    expect(list('7d').hasSessions).toBe(true)
  })

  it('carries no folder path, only project names', () => {
    session('a', '/Users/secret/work/app')
    hour('2026-10-28T10:00:00.000Z', 'a')
    expect(JSON.stringify(list('7d'))).not.toContain('secret')
  })
})

describe('getProjectList', () => {
  const opts = { now: at(NOW), timeZone: LA }
  it('returns no_consent in every state but granted, even for garbage input', () => {
    for (const status of ['not_granted', 'revoked', 'outdated'] as const) {
      expect(getProjectList(undefined, db, withStatus(status), opts)).toEqual({
        ok: false,
        error: 'no_consent'
      })
      expect(getProjectList({ selection: { range: '7d' } }, db, withStatus(status), opts)).toEqual({
        ok: false,
        error: 'no_consent'
      })
    }
    expect(getProjectList({ selection: { range: '7d' } }, db, withStatus('granted'), opts).ok).toBe(
      true
    )
  })

  it('throws a fixed message on invalid input when granted', () => {
    const bad = [
      undefined,
      {},
      { selection: { range: '90d' } },
      { selection: custom('2026-11-02', '2026-11-03') }, // from after today
      { selection: custom('2026-10-05', '2026-10-01') }
    ]
    for (const input of bad) {
      expect(
        () => getProjectList(input, db, withStatus('granted'), opts),
        JSON.stringify(input)
      ).toThrow('Invalid projects request')
    }
  })

  it('clamps a custom end after today', () => {
    const r = getProjectList(
      { selection: custom('2026-10-30', '2026-11-05') },
      db,
      withStatus('granted'),
      opts
    )
    expect(r.ok && r.data.range.toIso).toBe(NOWISO)
  })
})
