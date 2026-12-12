import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import {
  projectCatalog,
  projectHours,
  projectLastActivity,
  projectRatings,
  projectRollupRows,
  projectSessionFacts,
  projectSessionKeys,
  projectUsage
} from '../../../../src/main/store/repositories/projects'
import { anySessions } from '../../../../src/main/store/repositories/sessions'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-projects-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const NOWISO = '2026-10-31T20:00:00.000Z'
const ALL = { lo: '', hi: '9999' }

function session(id: string, cwd: string | null = '/w/a', endedAt: string | null = null): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, ended_at, source_path) VALUES (?, ?, ?, 'p')`
  ).run(id, cwd, endedAt)
}
function project(name: string, kept = 0): number {
  const r = db.prepare('SELECT project_id FROM projects WHERE name = ?').get(name) as
    { project_id: number } | undefined
  if (r) return r.project_id
  return Number(
    db.prepare('INSERT INTO projects (name, kept) VALUES (?, ?)').run(name, kept).lastInsertRowid
  )
}
function label(id: string, name: string, rating: number | null = null): void {
  db.prepare('INSERT INTO session_labels (session_id, project_id, rating) VALUES (?, ?, ?)').run(
    id,
    project(name),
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
const H1 = '2026-10-30T10:00:00.000Z'
const H2 = '2026-10-30T11:00:00.000Z'
const H3 = '2026-10-30T12:00:00.000Z'

const byKey = <T extends { project: string | null; cwd: string | null }>(rows: T[]) =>
  [...rows].sort((a, b) =>
    `${a.project ?? ''}|${a.cwd ?? ''}`.localeCompare(`${b.project ?? ''}|${b.cwd ?? ''}`)
  )

describe('projectUsage', () => {
  it('sums one row per label across folders, sessions and models', () => {
    session('a', '/w/one')
    session('b', '/w/two')
    label('a', 'App')
    label('b', 'App')
    hour(H1, 'a', { cost: 100 })
    hour(H1, 'a', { cost: 50, model: 'claude-opus-5-5', unpriced: 1 })
    hour(H2, 'b', { cost: 25, incomplete: 2 })
    const rows = projectUsage(db, ALL)
    expect(rows).toEqual([
      {
        project: 'App',
        cwd: null,
        n: 3,
        sessions: 2,
        cost: 175,
        unpriced: 1,
        incomplete: 2,
        ti: 30,
        tout: 15,
        tcr: 3,
        tcc: 0
      }
    ])
  })

  it('keeps rows inside [lo, hi] only, including hour_start = hi', () => {
    session('a')
    label('a', 'App')
    hour(H1, 'a', { cost: 1 })
    hour(H2, 'a', { cost: 2 })
    hour(H3, 'a', { cost: 4 })
    expect(projectUsage(db, { lo: H2, hi: H2 })[0]).toMatchObject({ cost: 2, n: 1 })
    expect(projectUsage(db, { lo: H2, hi: H3 })[0]).toMatchObject({ cost: 6, n: 2 })
  })

  it('keeps an all-NULL cost or token sum NULL, not 0', () => {
    session('a')
    label('a', 'App')
    hour(H1, 'a', { cost: null, tin: null, unpriced: 1 })
    expect(projectUsage(db, ALL)[0]).toMatchObject({ cost: null, ti: null, unpriced: 1 })
  })

  it('returns unlabelled sessions with a NULL project and their folder', () => {
    session('a', '/w/one')
    session('b', '/w/two')
    session('c', null)
    session('d', null)
    for (const id of ['a', 'b', 'c', 'd']) hour(H1, id, { cost: 10 })
    expect(byKey(projectUsage(db, ALL)).map((r) => [r.project, r.cwd, r.sessions])).toEqual([
      [null, null, 2],
      [null, '/w/one', 1],
      [null, '/w/two', 1]
    ])
  })

  it('shows a renamed project under its new name in every query', () => {
    session('a', '/w/one', '2026-10-30T10:30:00.000Z')
    label('a', 'Old', 4)
    hour(H1, 'a')
    db.prepare("UPDATE projects SET name = 'New' WHERE name = 'Old'").run()
    expect(projectUsage(db, ALL)[0]!.project).toBe('New')
    expect(projectHours(db, ALL)[0]!.project).toBe('New')
    expect(projectRatings(db, ALL)[0]!.project).toBe('New')
    expect(projectLastActivity(db)[0]!.project).toBe('New')
    expect(projectCatalog(db).map((r) => r.name)).toEqual(['New'])
  })
})

describe('projectHours', () => {
  it('returns each project hour once, whatever the sessions and models', () => {
    session('a')
    session('b')
    label('a', 'App')
    label('b', 'App')
    hour(H1, 'a')
    hour(H1, 'a', { model: 'claude-opus-5-5' })
    hour(H1, 'b')
    hour(H2, 'b')
    expect(
      projectHours(db, ALL)
        .map((r) => r.h)
        .sort()
    ).toEqual([H1, H2])
  })
})

describe('projectRatings', () => {
  it('counts per session, not per rollup row; unrated sessions add to of only', () => {
    session('a')
    session('b')
    session('c')
    label('a', 'App', 4)
    label('b', 'App', 2)
    label('c', 'App')
    hour(H1, 'a')
    hour(H2, 'a')
    hour(H1, 'b', { model: 'claude-opus-5-5' })
    hour(H1, 'c')
    expect(projectRatings(db, ALL)).toEqual([
      { project: 'App', cwd: null, of: 3, rated: 2, ratingSum: 6 }
    ])
  })

  it('only counts sessions with usage in the range', () => {
    session('a')
    session('b')
    label('a', 'App', 5)
    label('b', 'App', 1)
    hour(H1, 'a')
    hour(H3, 'b')
    expect(projectRatings(db, { lo: H1, hi: H2 })[0]).toMatchObject({ of: 1, ratingSum: 5 })
  })
})

describe('projectLastActivity', () => {
  it('ignores the range, prefers sessions.ended_at and falls back to the hour', () => {
    session('a', '/w/a', '2026-10-30T10:42:00.000Z')
    session('b', '/w/b', null)
    label('a', 'A')
    label('b', 'B')
    hour(H1, 'a')
    hour(H2, 'b')
    expect(byKey(projectLastActivity(db)).map((r) => [r.project, r.last])).toEqual([
      ['A', '2026-10-30T10:42:00.000Z'],
      ['B', H2]
    ])
  })

  it('leaves out a project whose sessions have no usage', () => {
    session('a')
    label('a', 'A')
    expect(projectLastActivity(db)).toEqual([])
  })

  it('gives the first activity: the earliest session start, else the first rollup hour', () => {
    session('a')
    session('b')
    session('c', '/w/c')
    db.prepare(
      "UPDATE sessions SET started_at = '2026-10-30T11:05:00.000Z' WHERE session_id = 'b'"
    ).run()
    label('a', 'A')
    label('b', 'A')
    label('c', 'C')
    db.prepare(
      "UPDATE sessions SET started_at = '2026-10-30T09:59:00.000Z' WHERE session_id = 'c'"
    ).run()
    hour(H3, 'a')
    hour(H2, 'b')
    hour(H1, 'c')
    expect(byKey(projectLastActivity(db)).map((r) => [r.project, r.first])).toEqual([
      ['A', '2026-10-30T11:05:00.000Z'],
      ['C', '2026-10-30T09:59:00.000Z']
    ])
  })
})

describe('projectSessionKeys', () => {
  it('returns every session with its label, or its folder when it has no labels row', () => {
    session('a', '/w/x')
    session('b', '/w/y')
    session('c', null)
    label('a', 'App')
    db.prepare("UPDATE projects SET name = 'Renamed' WHERE name = 'App'").run()
    const rows = projectSessionKeys(db).sort((x, y) => x.session_id.localeCompare(y.session_id))
    expect(rows).toEqual([
      { session_id: 'a', project: 'Renamed', cwd: null },
      { session_id: 'b', project: null, cwd: '/w/y' },
      { session_id: 'c', project: null, cwd: null }
    ])
  })
})

describe('projectSessionFacts', () => {
  it('reads the title override, task, rating, metrics cost and measures of the given sessions', () => {
    db.prepare(
      `INSERT INTO sessions (session_id, cwd, title, started_at, measured_api_duration_ms, measured_lines_added,
         measured_lines_removed, source_path) VALUES ('a', '/w/a', 'Imported', '2026-10-30T10:00:00.000Z', 5000, 7, 3, 'p')`
    ).run()
    session('b')
    session('c')
    label('a', 'A')
    const task = Number(db.prepare("INSERT INTO tasks (name) VALUES ('T1')").run().lastInsertRowid)
    db.prepare(
      "UPDATE session_labels SET title_override = 'Mine', task_id = ?, rating = 4 WHERE session_id = 'a'"
    ).run(task)
    db.prepare(
      "INSERT INTO session_metrics (session_id, cost_micro_usd, computed_at) VALUES ('a', 900, ?)"
    ).run(NOWISO)
    const rows = projectSessionFacts(db, ['a', 'b']).sort((x, y) =>
      x.session_id.localeCompare(y.session_id)
    )
    expect(rows).toEqual([
      {
        session_id: 'a',
        title: 'Mine',
        started_at: '2026-10-30T10:00:00.000Z',
        task: 'T1',
        rating: 4,
        cost: 900,
        api_ms: 5000,
        lines_added: 7,
        lines_removed: 3
      },
      {
        session_id: 'b',
        title: null,
        started_at: null,
        task: null,
        rating: null,
        cost: null,
        api_ms: null,
        lines_added: null,
        lines_removed: null
      }
    ])
  })
})

describe('projectRollupRows', () => {
  it('keeps the given sessions in [lo, hi] (hour_start = hi included) and keeps NULLs', () => {
    session('a')
    session('b')
    hour(H1, 'a')
    hour(H2, 'a', { cost: null, tin: null })
    hour(H3, 'a')
    hour(H2, 'b')
    const rows = projectRollupRows(db, { ids: ['a'], lo: H1, hi: H2 }).sort((x, y) =>
      x.h.localeCompare(y.h)
    )
    expect(rows.map((r) => [r.session_id, r.h, r.cost, r.ti])).toEqual([
      ['a', H1, 100, 10],
      ['a', H2, null, null]
    ])
    expect(rows[0]).toMatchObject({
      model: 'claude-sonnet-5-5',
      unpriced: 0,
      incomplete: 0,
      tout: 5,
      tcr: 1,
      tcc: 0
    })
  })
})

describe('projectCatalog', () => {
  it('returns a kept project with no sessions', () => {
    project('Spare', 1)
    expect(projectCatalog(db)).toEqual([{ name: 'Spare', sessions: 0, nullCwd: 0 }])
  })

  it('flags a project with a session that has no folder', () => {
    session('a', null)
    session('b', '/w/b')
    label('a', 'Unknown')
    label('b', 'B')
    const rows = projectCatalog(db).sort((x, y) => x.name.localeCompare(y.name))
    expect(rows).toEqual([
      { name: 'B', sessions: 1, nullCwd: 0 },
      { name: 'Unknown', sessions: 1, nullCwd: 1 }
    ])
  })
})

describe('anySessions', () => {
  it('is false on an empty database and true after one session', () => {
    expect(anySessions(db)).toBe(false)
    session('a')
    expect(anySessions(db)).toBe(true)
  })
})
