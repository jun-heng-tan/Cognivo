import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CSV_BOM,
  costStatus,
  detailCsv,
  guardText,
  isoOrEmpty,
  listCsv,
  num,
  pct,
  quoteCell,
  text,
  toCsv,
  usd
} from '../../../../src/main/domains/projects/csv'
import { projectDetail } from '../../../../src/main/domains/projects/detail'
import { listProjects } from '../../../../src/main/domains/projects/list'
import { openStore } from '../../../../src/main/store/connection'
import type {
  DashboardRangeInfo,
  ProjectCost,
  ProjectDetail,
  ProjectListPage,
  ProjectRow,
  ProjectSessionRow
} from '../../../../src/shared/ipc-contract'
import { call, derive, response, run, session } from './detail-fixture'

const LIST_HEADER =
  'project,project_kind,cost_usd,cost_status,cost_change_pct,cost_change_status,previous_cost_usd,' +
  'tokens_total,sessions,active_days,last_activity,avg_rating,rated_sessions,range_start,range_end'
const DETAIL_HEADER =
  'session_id,started_at,title,project,task,task_types,tags,rating,cost_usd,cost_status,tokens_total,' +
  'input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,range_start,range_end'

/** A small RFC 4180 reader: records of fields, quotes honoured. Strips the BOM. */
function parseCsv(csv: string): string[][] {
  const s = csv.startsWith(CSV_BOM) ? csv.slice(1) : csv
  const out: string[][] = []
  let row: string[] = []
  let f = ''
  let q = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        f += '"'
        i++
      } else if (c === '"') q = false
      else f += c
    } else if (c === '"') q = true
    else if (c === ',') {
      row.push(f)
      f = ''
    } else if (c === '\r' && s[i + 1] === '\n') {
      row.push(f)
      out.push(row)
      row = []
      f = ''
      i++
    } else f += c
  }
  if (f !== '' || row.length) {
    row.push(f)
    out.push(row)
  }
  return out
}

const cost = (microUsd: number | null, extra: Partial<ProjectCost> = {}): ProjectCost => ({
  microUsd,
  label: 'estimated',
  unpricedCount: 0,
  incompleteCount: 0,
  ...extra
})

const RANGE: DashboardRangeInfo = {
  id: '30d',
  fromIso: '2026-10-01T07:00:00.000Z',
  toIso: '2026-10-31T20:00:00.000Z',
  granularity: 'day',
  timeZone: 'America/Los_Angeles'
}

const row = (extra: Partial<ProjectRow> = {}): ProjectRow => ({
  name: 'alpha',
  kind: 'normal',
  cost: cost(12_345_600),
  change: { value: -0.0812, previousMicroUsd: 13_000_000 },
  tokens: 1_234_567,
  sessions: 3,
  activeDays: 2,
  lastActivity: '2026-10-30T17:00:00Z',
  rating: { avg: 3.6667, rated: 3, of: 3 },
  ...extra
})

const page = (rows: ProjectRow[], range = RANGE): ProjectListPage => ({
  range,
  hasSessions: true,
  rows
})

const sess = (extra: Partial<ProjectSessionRow> = {}): ProjectSessionRow => ({
  sessionId: 's-1',
  title: 'Fix, the "retry"',
  startedAt: '2026-10-30T10:00:00.000Z',
  task: 'JIRA-1',
  taskTypes: ['Bug fix', 'Review'],
  tags: ['urgent'],
  rating: 4,
  cost: cost(5_000_000),
  tokens: 1000,
  tokensByKind: { input: 100, output: 200, cacheRead: 600, cacheWrite: 100, total: 1000 },
  ...extra
})

const detail = (sessions: ProjectSessionRow[], range = RANGE): ProjectDetail => ({
  name: 'alpha',
  kind: 'normal',
  range,
  firstActivity: null,
  lastActivity: null,
  headline: null,
  costSeries: { models: [], buckets: [] },
  byModel: [],
  byTask: [],
  byTaskType: [],
  byTag: [],
  topSessions: [],
  skills: [],
  subagents: [],
  sessions
})

const records = (csv: string): Record<string, string>[] => {
  const [head, ...rest] = parseCsv(csv)
  return rest.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i] ?? ''])))
}

describe('file format', () => {
  it('starts with a BOM and the fixed list header, CRLF everywhere', () => {
    const csv = listCsv(page([row()]), '')
    expect(csv.startsWith(CSV_BOM + LIST_HEADER + '\r\n')).toBe(true)
    expect(csv.endsWith('\r\n')).toBe(true)
    expect(csv.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
  })

  it('has the fixed detail header', () => {
    expect(detailCsv(detail([])).startsWith(CSV_BOM + DETAIL_HEADER + '\r\n')).toBe(true)
    expect(detailCsv(detail([]))).toBe(CSV_BOM + DETAIL_HEADER + '\r\n')
  })

  it('quotes commas, quotes, line breaks and edge whitespace', () => {
    expect(quoteCell('a,b')).toBe('"a,b"')
    expect(quoteCell('say "hi"')).toBe('"say ""hi"""')
    expect(quoteCell('a\nb')).toBe('"a\nb"')
    expect(quoteCell('a\r\nb')).toBe('"a\r\nb"')
    expect(quoteCell(' a')).toBe('" a"')
    expect(quoteCell('plain')).toBe('plain')
    const tricky = ['a,b', 'q "x"', 'line1\r\nline2', ' pad ']
    const csv = toCsv(
      ['h'],
      tricky.map((t) => [text(t)])
    )
    expect(
      parseCsv(csv)
        .slice(1)
        .map((r) => r[0])
    ).toEqual(tricky)
  })

  it('guards text that a spreadsheet would read as a formula, never numbers', () => {
    for (const v of ['=SUM(A1)', '+1', '-cmd', '@x', '\tx', '\rx'])
      expect(guardText(v)).toBe(`'${v}`)
    expect(guardText('safe')).toBe('safe')
    const csv = toCsv(['a', 'b'], [[text('=1+1'), num('-8')]])
    expect(parseCsv(csv)[1]).toEqual(["'=1+1", '-8'])
    const r = records(listCsv(page([row({ name: '-rf' })]), ''))[0]!
    expect(r.project).toBe("'-rf")
    expect(r.cost_change_pct).toBe('-8.1')
  })
})

describe('values', () => {
  it('writes exact USD from micro-dollars', () => {
    expect(usd(1)).toBe('0.000001')
    expect(usd(12_345_600)).toBe('12.3456')
    expect(usd(0)).toBe('0')
    expect(usd(3_000_000)).toBe('3')
    expect(usd(null)).toBeNull()
  })

  it('writes ISO dates in UTC, empty when unknown', () => {
    expect(isoOrEmpty('2026-10-30T17:00:00Z')).toBe('2026-10-30T17:00:00.000Z')
    expect(isoOrEmpty(null)).toBeNull()
    expect(isoOrEmpty('nope')).toBeNull()
  })

  it('rounds the change to one decimal', () => {
    expect(pct(0.234)).toBe('23.4')
    expect(pct(-0.0001)).toBe('0')
    expect(pct(null)).toBeNull()
  })

  it('names every cost status', () => {
    expect(costStatus(null)).toBe('no_usage')
    expect(costStatus(cost(5))).toBe('complete')
    expect(costStatus(cost(5, { reason: 'unpriced', unpricedCount: 1 }))).toBe('partial_unpriced')
    expect(costStatus(cost(5, { reason: 'incomplete', incompleteCount: 1 }))).toBe(
      'partial_incomplete'
    )
    expect(costStatus(cost(null, { reason: 'unpriced' }))).toBe('unpriced')
    expect(costStatus(cost(null, { reason: 'incomplete' }))).toBe('incomplete')
    expect(costStatus(cost(null, { reason: 'pricing_unavailable' }))).toBe('pricing_unavailable')
    expect(costStatus(cost(null, { reason: 'no_usage' }))).toBe('no_usage')
  })
})

describe('listCsv', () => {
  it('writes a project row with integer tokens, ISO dates and the range', () => {
    const r = records(listCsv(page([row()]), ''))[0]!
    expect(r).toEqual({
      project: 'alpha',
      project_kind: 'normal',
      cost_usd: '12.3456',
      cost_status: 'complete',
      cost_change_pct: '-8.1',
      cost_change_status: '',
      previous_cost_usd: '13',
      tokens_total: '1234567',
      sessions: '3',
      active_days: '2',
      last_activity: '2026-10-30T17:00:00.000Z',
      avg_rating: '3.67',
      rated_sessions: '3',
      range_start: '2026-10-01T07:00:00.000Z',
      range_end: '2026-10-31T20:00:00.000Z'
    })
  })

  it('leaves unknown values empty, never 0', () => {
    const none = row({
      name: 'idle',
      kind: 'unused',
      cost: null,
      change: null,
      tokens: null,
      sessions: null,
      activeDays: null,
      lastActivity: null,
      rating: null
    })
    const hidden = row({
      name: 'h',
      cost: cost(null, { reason: 'unpriced', unpricedCount: 2 }),
      change: { value: null, previousMicroUsd: null, reason: 'partial' },
      tokens: null,
      rating: { avg: null, rated: 0, of: 2 }
    })
    const all: DashboardRangeInfo = { ...RANGE, id: 'all', fromIso: null }
    const [a, b] = records(listCsv(page([none, hidden], all), ''))
    expect(a).toMatchObject({
      project_kind: 'unused',
      cost_usd: '',
      cost_status: 'no_usage',
      cost_change_pct: '',
      cost_change_status: 'no_usage',
      previous_cost_usd: '',
      tokens_total: '',
      sessions: '',
      active_days: '',
      last_activity: '',
      avg_rating: '',
      rated_sessions: '',
      range_start: ''
    })
    expect(b).toMatchObject({
      cost_usd: '',
      cost_status: 'unpriced',
      cost_change_status: 'partial',
      tokens_total: '',
      avg_rating: '',
      rated_sessions: '0'
    })
  })

  it('keeps only projects matching the search, in the given order', () => {
    const p = page([row({ name: 'Alpha' }), row({ name: 'beta' }), row({ name: 'palace' })])
    expect(records(listCsv(p, ' AL ')).map((r) => r.project)).toEqual(['Alpha', 'palace'])
    expect(records(listCsv(p, '')).map((r) => r.project)).toEqual(['Alpha', 'beta', 'palace'])
    expect(records(listCsv(p, 'zzz'))).toEqual([])
  })
})

describe('detailCsv', () => {
  it('writes one row per session with names joined and token kinds', () => {
    const r = records(detailCsv(detail([sess()])))[0]!
    expect(r).toEqual({
      session_id: 's-1',
      started_at: '2026-10-30T10:00:00.000Z',
      title: 'Fix, the "retry"',
      project: 'alpha',
      task: 'JIRA-1',
      task_types: 'Bug fix; Review',
      tags: 'urgent',
      rating: '4',
      cost_usd: '5',
      cost_status: 'complete',
      tokens_total: '1000',
      input_tokens: '100',
      output_tokens: '200',
      cache_read_tokens: '600',
      cache_write_tokens: '100',
      range_start: '2026-10-01T07:00:00.000Z',
      range_end: '2026-10-31T20:00:00.000Z'
    })
  })

  it('leaves unknown session values empty', () => {
    const r = records(
      detailCsv(
        detail([
          sess({
            title: null,
            startedAt: null,
            task: null,
            taskTypes: [],
            tags: [],
            rating: null,
            cost: cost(7, { reason: 'incomplete', incompleteCount: 1 }),
            tokens: null,
            tokensByKind: { input: 5, output: null, cacheRead: 0, cacheWrite: 0, total: null }
          })
        ])
      )
    )[0]!
    expect(r).toMatchObject({
      title: '',
      started_at: '',
      task: '',
      task_types: '',
      tags: '',
      rating: '',
      cost_usd: '0.000007',
      cost_status: 'partial_incomplete',
      tokens_total: '',
      input_tokens: '5',
      output_tokens: '',
      cache_read_tokens: '0'
    })
  })
})

describe('on stored sessions', () => {
  const OPTS = { now: () => new Date('2026-10-31T20:00:00.000Z'), timeZone: 'America/Los_Angeles' }
  const AT = (h: number): string => `2026-10-30T${String(h).padStart(2, '0')}:00:00.000Z`
  let dir: string
  let db: Database.Database
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cognivo-project-csv-'))
    db = openStore(join(dir, 't.db'))
  })
  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('writes the same numbers as the list and the detail', () => {
    session(db, 'a', { project: 'App', title: 'One', startedAt: AT(17), task: 'T', tags: ['x'] })
    session(db, 'b', { project: 'App', startedAt: AT(18), rating: 5 })
    session(db, 'c', { project: 'Tool', startedAt: AT(19) })
    response(db, 'a', AT(17), { cost: 1_234_567, tin: 100, tout: 50, tcr: 300, tcc: 20 })
    response(db, 'b', AT(18), { cost: null })
    response(db, 'c', AT(19), { cost: 42 })
    derive(db)

    const pageData = listProjects(db, { range: '7d' }, OPTS)
    const list = records(listCsv(pageData, ''))
    expect(list.map((r) => r.project)).toEqual(pageData.rows.map((r) => r.name))
    for (const [i, r] of pageData.rows.entries()) {
      expect(list[i]!.cost_usd).toBe(usd(r.cost?.microUsd) ?? '')
      expect(list[i]!.tokens_total).toBe(r.tokens === null ? '' : String(r.tokens))
      expect(list[i]!.sessions).toBe(String(r.sessions))
    }
    expect(list.find((r) => r.project === 'App')!.cost_status).toBe('partial_unpriced')

    const d = projectDetail(db, { range: '7d' }, 'App', OPTS)!
    const rows = records(detailCsv(d))
    expect(rows.map((r) => r.session_id)).toEqual(['b', 'a'])
    const a = rows.find((r) => r.session_id === 'a')!
    expect(a).toMatchObject({
      title: 'One',
      project: 'App',
      task: 'T',
      tags: 'x',
      cost_usd: '1.234567',
      cost_status: 'complete',
      tokens_total: '470',
      input_tokens: '100',
      output_tokens: '50',
      cache_read_tokens: '300',
      cache_write_tokens: '20'
    })
    const b = rows.find((r) => r.session_id === 'b')!
    expect(b).toMatchObject({ cost_usd: '', cost_status: 'unpriced', rating: '5' })
    const summed = rows.reduce((n, r) => n + Math.round(Number(r.cost_usd || 0) * 1e6), 0)
    expect(summed).toBe(d.headline!.cost.microUsd)
  })

  it('respects the search on stored projects', () => {
    for (const [id, p] of [
      ['a', 'Alpha'],
      ['b', 'Beta'],
      ['c', 'palace']
    ] as const) {
      session(db, id, { project: p, startedAt: AT(17) })
      response(db, id, AT(17))
    }
    derive(db)
    const csv = listCsv(listProjects(db, { range: '7d' }, OPTS), 'al')
    expect(
      records(csv)
        .map((r) => r.project)
        .sort()
    ).toEqual(['Alpha', 'palace'])
  })

  it('contains no conversation or path text, only titles and label names', () => {
    session(db, 'a', {
      project: 'App',
      cwd: '/Users/SECRET_user/app',
      title: 'Visible title',
      gitBranch: 'SECRET_branch',
      note: 'SECRET_note',
      task: 'Task',
      taskTypes: ['Type'],
      tags: ['Tag'],
      startedAt: AT(17)
    })
    session(db, 'u', { cwd: '/Users/SECRET_user/tool', title: 'Tool title', startedAt: AT(18) })
    const m = response(db, 'a', AT(17), { skill: 'review' })
    call(db, 'a', m, { skill: 'review', fileHash: 'SECRET_hash', at: AT(17) })
    const t = call(db, 'a', m, { name: 'Agent', id: 'SECRET_tool' })
    run(db, 'a', 'SECRET_agent', 'Explore', t)
    response(db, 'a', AT(18), { agent: 'SECRET_agent' })
    response(db, 'u', AT(18))
    db.prepare(
      "INSERT INTO turns (turn_id, session_id, prompted_at, git_branch) VALUES ('SECRET_turn', 'a', ?, 'SECRET_b')"
    ).run(AT(17))
    derive(db)
    for (const range of ['7d', 'all'] as const) {
      const list = listCsv(listProjects(db, { range }, OPTS), '')
      const app = detailCsv(projectDetail(db, { range }, 'App', OPTS)!)
      const tool = detailCsv(projectDetail(db, { range }, 'tool', OPTS)!)
      for (const csv of [list, app, tool]) expect(csv).not.toContain('SECRET_')
      expect(app).toContain('Visible title')
      expect(app).toContain('Task')
      expect(app).toContain('Type')
      expect(app).toContain('Tag')
      expect(tool).toContain('Tool title')
    }
  })
})
