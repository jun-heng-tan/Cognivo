import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listSessions, parseSessionListQuery } from '../../../../src/main/domains/sessions/queries'
import { handleSessionsList } from '../../../../src/main/ipc/sessions'
import type {
  ConsentState,
  SessionLabels,
  SessionListQuery
} from '../../../../src/shared/ipc-contract'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import {
  ensureDefaultLabels,
  updateSessionLabels
} from '../../../../src/main/domains/sessions/labels'

const LA = 'America/Los_Angeles'
const NOWISO = '2026-11-01T00:00:00.000Z'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-sessions-'))
  db = openStore(join(dir, 't.db'))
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
  branch?: string | null
  /** Cached metrics; omit for a session with no metrics row. */
  m?: {
    cost?: number | null
    costReason?: string | null
    uncosted?: number
    tokens?: [number | null, number | null, number | null, number | null]
    errs?: number | null
    errsReason?: string | null
  }
}
function session(id: string, s: S = {}): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, title, started_at, ended_at, git_branch, source_path)
     VALUES (?, ?, ?, ?, ?, ?, 'p')`
  ).run(
    id,
    s.cwd === undefined ? '/home/u/proj-a' : s.cwd,
    s.title ?? null,
    s.start === undefined ? '2026-10-10T10:00:00.000Z' : s.start,
    s.end ?? null,
    s.branch ?? null
  )
  if (!s.m) return
  const t = s.m.tokens ?? [1, 1, 1, 1]
  db.prepare(
    `INSERT INTO session_metrics (session_id, total_input_tokens, total_output_tokens, total_cache_read_tokens,
       total_cache_creation_tokens, cost_micro_usd, cost_reason, uncosted_message_count, error_count,
       error_count_reason, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    ...t,
    s.m.cost === undefined ? 100 : s.m.cost,
    s.m.costReason ?? null,
    s.m.uncosted ?? 0,
    s.m.errs === undefined ? 0 : s.m.errs,
    s.m.errsReason ?? null,
    NOWISO
  )
}
let msgN = 0
function message(sessionId: string, o: { model?: string; skill?: string | null } = {}): void {
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, model, occurred_at, skill) VALUES (?, ?, ?, ?, ?)`
  ).run(`m${++msgN}`, sessionId, o.model ?? 'claude-sonnet-5-5', NOWISO, o.skill ?? null)
}
function rollup(sessionId: string, model: string): void {
  db.prepare(
    `INSERT INTO usage_rollup (hour_start, session_id, model_key, request_count, computed_at)
     VALUES ('2026-10-10T10:00:00.000Z', ?, ?, 1, ?)`
  ).run(sessionId, model, NOWISO)
}

const Q: SessionListQuery = {
  page: 1,
  sort: 'start',
  search: '',
  projects: [],
  models: [],
  taskTypes: [],
  tasks: [],
  tags: [],
  rating: null,
  from: null,
  to: null
}
const list = (q: Partial<SessionListQuery> = {}) =>
  listSessions(db, { ...Q, ...q }, { timeZone: LA })
const ids = (q: Partial<SessionListQuery> = {}) => list(q).items.map((c) => c.sessionId)
const day = (d: number, h = 10) =>
  `2026-10-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`

describe('paging', () => {
  it('serves 10 per page, newest first, with the total and page count', () => {
    for (let d = 1; d <= 23; d++) session(`s${d}`, { start: day(d) })
    const p1 = list()
    expect(p1).toMatchObject({ total: 23, page: 1, pageCount: 3, pageSize: 10 })
    expect(p1.items.map((c) => c.sessionId)).toEqual(
      Array.from({ length: 10 }, (_, i) => `s${23 - i}`)
    )
    expect(ids({ page: 3 })).toEqual(['s3', 's2', 's1'])
  })

  it('clamps a page past the end to the last page', () => {
    for (let d = 1; d <= 12; d++) session(`s${d}`, { start: day(d) })
    expect(list({ page: 9 })).toMatchObject({ page: 2, pageCount: 2 })
    expect(ids({ page: 9 })).toEqual(['s2', 's1'])
  })

  it('reports one empty page when there are no sessions', () => {
    expect(list()).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 })
  })
})

describe('sorting', () => {
  beforeEach(() => {
    session('cheap', { start: day(3), m: { cost: 10, tokens: [1, 1, 1, 1], errs: 5 } })
    session('dear', { start: day(1), m: { cost: 900, tokens: [100, 100, 100, 100], errs: 0 } })
    session('unpriced', {
      start: day(4),
      m: { cost: null, costReason: 'unpriced', tokens: [5, 5, null, 5], errs: null }
    })
    session('mid', { start: day(2), m: { cost: 50, tokens: [10, 10, 10, 10], errs: 2 } })
    session('nostart', { start: null, m: { cost: 20 } })
  })

  it('sorts by start date with a missing start last', () => {
    expect(ids()).toEqual(['unpriced', 'cheap', 'mid', 'dear', 'nostart'])
  })

  it('sorts by cost, never treating "not available" as 0', () => {
    expect(ids({ sort: 'cost' })).toEqual(['dear', 'mid', 'nostart', 'cheap', 'unpriced'])
  })

  it('sorts by total tokens (all four types); any missing part makes it not available', () => {
    const p = list({ sort: 'tokens' })
    // cheap and nostart tie on 4 tokens: ties fall back to start date, missing start last.
    expect(p.items.map((c) => c.sessionId)).toEqual(['dear', 'mid', 'cheap', 'nostart', 'unpriced'])
    expect(p.items[0]?.totalTokens).toEqual({ value: 400, label: 'measured' })
    expect(p.items.at(-1)?.totalTokens).toEqual({
      value: null,
      label: 'measured',
      reason: 'incomplete'
    })
  })

  it('sorts by errored tool calls with not available last', () => {
    expect(ids({ sort: 'errors' })).toEqual(['cheap', 'mid', 'dear', 'nostart', 'unpriced'])
  })
})

describe('filters', () => {
  it('groups folders with the same last segment into one project; no folder is "Unknown"', () => {
    session('a', { cwd: '/home/u/api' })
    session('b', { cwd: '/work/clients/api/' })
    session('c', { cwd: '/home/u/web' })
    session('d', { cwd: null })
    expect(list().options.projects).toEqual(['api', 'Unknown', 'web'])
    expect(ids({ projects: ['api'] }).sort()).toEqual(['a', 'b'])
    expect(ids({ projects: ['Unknown'] })).toEqual(['d'])
    expect(ids({ projects: ['web', 'Unknown'] }).sort()).toEqual(['c', 'd'])
    expect(ids({ projects: ['nope'] })).toEqual([])
    expect(list({ projects: ['api'] }).items[0]?.project).toBe('api')
  })

  it('matches a model used in any response, and lists known models only', () => {
    session('a')
    session('b')
    session('c')
    rollup('a', 'claude-opus-5-5')
    rollup('a', 'claude-haiku-5-5')
    rollup('b', 'claude-sonnet-5-5')
    rollup('c', 'unknown')
    expect(list().options.models).toEqual([
      'claude-haiku-5-5',
      'claude-opus-5-5',
      'claude-sonnet-5-5'
    ])
    expect(ids({ models: ['claude-haiku-5-5'] })).toEqual(['a'])
    expect(ids({ models: ['claude-haiku-5-5', 'claude-sonnet-5-5'] }).sort()).toEqual(['a', 'b'])
  })

  it('filters by whole local days of the session start, inclusive, excluding unknown starts', () => {
    // Los Angeles is UTC-7 in October: Oct 10 local = 07:00Z Oct 10 to 07:00Z Oct 11.
    session('before', { start: '2026-10-10T06:59:59.000Z' })
    session('first', { start: '2026-10-10T07:00:00.000Z' })
    session('last', { start: '2026-10-11T06:59:59.000Z' })
    session('after', { start: '2026-10-11T07:00:00.000Z' })
    session('nostart', { start: null })
    expect(ids({ from: '2026-10-10', to: '2026-10-10' })).toEqual(['last', 'first'])
    expect(ids({ from: '2026-10-10' })).toEqual(['after', 'last', 'first'])
    expect(ids({ to: '2026-10-09' })).toEqual(['before'])
  })

  it('searches title and project, case-insensitively, with wildcards taken literally', () => {
    session('a', { title: 'Fix LOGIN redirect', cwd: '/x/web' })
    session('b', { title: 'Other', cwd: '/x/payments-api' })
    session('c', { title: '100% done_now', cwd: '/x/web' })
    session('d', { title: 'nothing', cwd: '/x/web' })
    expect(ids({ search: 'login' })).toEqual(['a'])
    expect(ids({ search: 'PAYMENTS' })).toEqual(['b'])
    expect(ids({ search: '%' })).toEqual(['c'])
    expect(ids({ search: '_' })).toEqual(['c'])
    expect(ids({ search: '   ' }).length).toBe(4)
  })

  it('combines filters', () => {
    session('a', { title: 'Fix login', cwd: '/x/web', start: day(5) })
    session('b', { title: 'Fix login', cwd: '/x/api', start: day(5) })
    session('c', { title: 'Fix login', cwd: '/x/web', start: day(20) })
    rollup('a', 'claude-opus-5-5')
    rollup('b', 'claude-opus-5-5')
    rollup('c', 'claude-opus-5-5')
    expect(
      ids({
        search: 'login',
        projects: ['web'],
        models: ['claude-opus-5-5'],
        from: '2026-10-01',
        to: '2026-10-10'
      })
    ).toEqual(['a'])
  })
})

describe('cards', () => {
  it('carries the stored figures with their certainty', () => {
    session('a', {
      title: 'Fix login',
      cwd: '/home/u/api',
      start: '2026-10-10T10:00:00.000Z',
      end: '2026-10-10T11:12:00.000Z',
      branch: 'fix/login',
      m: { cost: 6_200_000, uncosted: 2, tokens: [1, 2, 3, 4], errs: 3 }
    })
    expect(list().items[0]).toEqual({
      sessionId: 'a',
      title: 'Fix login',
      startedAt: '2026-10-10T10:00:00.000Z',
      durationMs: { value: 72 * 60_000, label: 'measured' },
      project: 'api',
      cost: { value: 6_200_000, label: 'estimated', uncostedMessages: 2 },
      totalTokens: { value: 10, label: 'measured' },
      erroredToolCalls: { value: 3, label: 'measured' },
      skills: [],
      gitBranch: 'fix/login',
      rating: null,
      task: null,
      taskTypes: [],
      tags: []
    })
  })

  it('gives reasons for values that are not available', () => {
    session('priced-none', {
      m: { cost: null, costReason: 'unpriced', errs: null, errsReason: 'no_error_data' }
    })
    session('no-metrics', { start: day(1) })
    const [a, b] = list().items
    expect(a?.cost).toMatchObject({ value: null, reason: 'unpriced' })
    expect(a?.erroredToolCalls).toMatchObject({ value: null, reason: 'no_error_data' })
    expect(a?.durationMs).toEqual({ value: null, label: 'measured', reason: 'missing_times' })
    expect(b?.cost).toMatchObject({ value: null, reason: 'not_computed' })
    expect(b?.totalTokens).toMatchObject({ value: null, reason: 'not_computed' })
    expect(b?.erroredToolCalls).toMatchObject({ value: null, reason: 'not_computed' })
  })

  it('adds called skills after attributed ones, joining a plugin prefix', () => {
    session('a')
    message('a', { skill: 'debugging' })
    const t = db.prepare(
      `INSERT INTO tool_events (tool_use_id, message_id, session_id, tool_name, skill_name)
       VALUES (?, (SELECT MAX(message_id) FROM api_messages), 'a', 'Skill', ?)`
    )
    t.run('t1', 'plug:debugging')
    t.run('t2', 'testing')
    expect(list().items[0]?.skills).toEqual(['debugging', 'testing'])
  })

  it('shows the branch with the most turns, the latest on a tie, else the last seen', () => {
    session('a', { branch: 'seen' })
    expect(list().items[0]?.gitBranch).toBe('seen')
    const t = db.prepare(
      "INSERT INTO turns (turn_id, session_id, prompted_at, git_branch) VALUES (?, 'a', ?, ?)"
    )
    t.run('1', day(1), 'main')
    t.run('2', day(2), 'feat')
    expect(list().items[0]?.gitBranch).toBe('feat')
    t.run('3', day(3), 'main')
    expect(list().items[0]?.gitBranch).toBe('main')
  })

  it('lists distinct attributed skills, most used first', () => {
    session('a')
    message('a', { skill: 'testing' })
    message('a', { skill: 'debugging' })
    message('a', { skill: 'debugging' })
    message('a', { skill: null })
    expect(list().items[0]?.skills).toEqual(['debugging', 'testing'])
  })
})

describe('parseSessionListQuery', () => {
  it('accepts a valid query', () => {
    expect(parseSessionListQuery({ ...Q, from: '2026-10-01', to: '2026-10-01' })).toEqual({
      ...Q,
      from: '2026-10-01',
      to: '2026-10-01'
    })
  })

  it.each([
    ['not an object', null],
    ['page 0', { ...Q, page: 0 }],
    ['fractional page', { ...Q, page: 1.5 }],
    ['unknown sort', { ...Q, sort: 'health' }],
    ['rating min above max', { ...Q, rating: { min: 4, max: 2 } }],
    ['rating 0', { ...Q, rating: { min: 0, max: 5 } }],
    ['fractional rating', { ...Q, rating: { min: 1.5, max: 5 } }],
    ['unknown rating word', { ...Q, rating: 'unrated' }],
    ['too many tags', { ...Q, tags: Array.from({ length: 51 }, (_, i) => `t${i}`) }],
    ['empty task type', { ...Q, taskTypes: [''] }],
    ['non-string task', { ...Q, tasks: [3] }],
    ['long search', { ...Q, search: 'x'.repeat(201) }],
    ['too many projects', { ...Q, projects: Array.from({ length: 51 }, (_, i) => `p${i}`) }],
    ['non-string model', { ...Q, models: [1] }],
    ['empty project name', { ...Q, projects: [''] }],
    ['impossible date', { ...Q, from: '2026-02-30' }],
    ['from after to', { ...Q, from: '2026-10-02', to: '2026-10-01' }]
  ])('rejects %s', (_label, input) => {
    expect(parseSessionListQuery(input)).toBeNull()
  })
})

describe('handleSessionsList', () => {
  const withStatus = (status: ConsentState['status']) =>
    ({
      getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
    }) as unknown as SettingsStore

  it('refuses without consent', () => {
    expect(handleSessionsList(Q, db, withStatus('revoked'))).toEqual({
      ok: false,
      error: 'no_consent'
    })
  })

  it('throws on an invalid query', () => {
    expect(() => handleSessionsList({ ...Q, page: -1 }, db, withStatus('granted'))).toThrow(
      'Invalid sessions query'
    )
  })

  it('returns the page when consent is granted', () => {
    session('a')
    const r = handleSessionsList(Q, db, withStatus('granted'))
    expect(r.ok && r.data.items.map((c) => c.sessionId)).toEqual(['a'])
  })
})

describe('user labels on the list', () => {
  const label = (sessionId: string, o: { title?: string | null; project: string }): void => {
    updateSessionLabels(db, {
      sessionId,
      title: o.title ?? null,
      project: o.project,
      task: null,
      taskTypes: [],
      tags: [],
      rating: null,
      note: null
    })
  }

  it('shows the user’s title and project over the imported ones', () => {
    session('a', { title: 'Imported', cwd: '/home/u/proj-a' })
    ensureDefaultLabels(db)
    label('a', { title: 'Mine', project: 'client-x' })
    expect(list().items[0]).toMatchObject({ title: 'Mine', project: 'client-x' })
    label('a', { project: 'client-x' })
    expect(list().items[0]!.title).toBe('Imported')
  })

  it('filters and offers projects by label, and falls back to the folder without labels', () => {
    session('a', { cwd: '/home/u/proj-a' })
    session('b', { cwd: '/home/u/proj-a' })
    ensureDefaultLabels(db)
    label('b', { project: 'client-x' })
    session('c', { cwd: '/home/u/proj-c' }) // no labels yet
    expect(list().options.projects).toEqual(['client-x', 'proj-a', 'proj-c'])
    expect(ids({ projects: ['client-x'] })).toEqual(['b'])
    expect(ids({ projects: ['PROJ-A'] })).toEqual(['a'])
    expect(ids({ projects: ['proj-c'] })).toEqual(['c'])
  })

  it('searches the user’s title and project', () => {
    session('a', { title: 'Imported', cwd: '/home/u/proj-a' })
    session('b', { title: 'Other', cwd: '/home/u/proj-b' })
    ensureDefaultLabels(db)
    label('a', { title: 'Needle here', project: 'proj-a' })
    label('b', { project: '100%_client' })
    expect(ids({ search: 'needle' })).toEqual(['a'])
    expect(ids({ search: 'imported' })).toEqual([])
    expect(ids({ search: '%_c' })).toEqual(['b'])
  })
})

describe('labels: filters, sort, search and card fields', () => {
  const base: Omit<SessionLabels, 'project'> = {
    title: null,
    task: null,
    taskTypes: [],
    tags: [],
    rating: null,
    note: null
  }
  const label = (sessionId: string, o: Partial<SessionLabels> = {}): void => {
    updateSessionLabels(db, { ...base, sessionId, project: 'p', ...o })
  }
  // Newest first by default: d (Oct 4) to a (Oct 1).
  beforeEach(() => {
    session('a', { start: day(1) })
    session('b', { start: day(2) })
    session('c', { start: day(3) })
    session('d', { start: day(4) })
    ensureDefaultLabels(db)
    label('a', { rating: 5, taskTypes: ['Bug fix'], tags: ['auth', 'urgent'], task: 'JIRA-1' })
    label('b', { rating: 2, taskTypes: ['Docs'], tags: ['docs'], note: 'Needle in the note' })
    label('c', { rating: 4, taskTypes: ['Bug fix', 'Review'], task: 'JIRA-2' })
  })

  it('shows the rating, task, task types and tags on the card', () => {
    const a = list().items.find((c) => c.sessionId === 'a')!
    expect(a).toMatchObject({
      rating: 5,
      task: 'JIRA-1',
      taskTypes: ['Bug fix'],
      tags: ['auth', 'urgent']
    })
    expect(list().items.find((c) => c.sessionId === 'd')).toMatchObject({
      rating: null,
      task: null,
      taskTypes: [],
      tags: []
    })
  })

  it('sorts by rating, highest first, with Not rated last', () => {
    expect(ids({ sort: 'rating' })).toEqual(['a', 'c', 'b', 'd'])
  })

  it('filters by task type (any of), task and tag, ignoring case', () => {
    expect(ids({ taskTypes: ['bug fix'] })).toEqual(['c', 'a'])
    expect(ids({ taskTypes: ['Docs', 'Review'] })).toEqual(['c', 'b'])
    expect(ids({ tasks: ['JIRA-2'] })).toEqual(['c'])
    expect(ids({ tags: ['AUTH', 'docs'] })).toEqual(['b', 'a'])
  })

  it('filters by a rating range or Not rated, never treating Not rated as 0', () => {
    expect(ids({ rating: { min: 4, max: 5 } })).toEqual(['c', 'a'])
    expect(ids({ rating: { min: 1, max: 2 } })).toEqual(['b'])
    expect(ids({ rating: 'not_rated' })).toEqual(['d'])
  })

  it('combines label filters with each other and with the others', () => {
    expect(ids({ taskTypes: ['Bug fix'], rating: { min: 5, max: 5 } })).toEqual(['a'])
    expect(ids({ taskTypes: ['Bug fix'], tags: ['auth'], to: '2026-10-01' })).toEqual(['a'])
    expect(ids({ taskTypes: ['Bug fix'], tags: ['docs'] })).toEqual([])
  })

  it('searches the task, tags and rating note', () => {
    expect(ids({ search: 'jira-2' })).toEqual(['c'])
    expect(ids({ search: 'urgent' })).toEqual(['a'])
    expect(ids({ search: 'needle' })).toEqual(['b'])
  })

  it('offers the task, tag and task type names that exist', () => {
    expect(list().options).toMatchObject({
      tasks: ['JIRA-1', 'JIRA-2'],
      tags: ['auth', 'docs', 'urgent'],
      taskTypes: ['Bug fix', 'Docs', 'Review']
    })
  })
})
