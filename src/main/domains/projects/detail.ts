// Read-only Projects detail: every figure of one project for the selected range (spec §5). Pure: takes a
// better-sqlite3 connection, a clock and a time zone. Logic only; the SQL lives in store/repositories.
// The project's sessions are picked with the list's key (nameOf, ignoring case), so the detail covers the
// same sessions as its list row and the Overview. Cost and tokens come from the hourly rollup in the range
// (PD10). NULL means "not available", never 0. No conversation text: titles and label names only.
import type Database from 'better-sqlite3'
import { attributeSkills, matchCalledSkills } from '@engine/skill-attribution'
import { hourOf } from '@engine/usage-rollup'
import { projectDetailRequestSchema } from '@shared/contract/projects.schema'
import type {
  DashboardSelection,
  Figure,
  ProjectBreakdownRow,
  ProjectCostBucket,
  ProjectDetail,
  ProjectDetailRequest,
  ProjectDetailResult,
  ProjectErrorRate,
  ProjectHeadline,
  ProjectModelRow,
  ProjectRating,
  ProjectSessionRow,
  ProjectSkillRow,
  ProjectSubagentRow,
  ProjectTokens,
  ProjectUnitCost
} from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { parseDashboardRequest } from '@main/domains/period/request'
import {
  bucketKeys,
  buildBuckets,
  previousPeriod,
  rangeInfo,
  resolveBounds,
  type Bounds
} from '@main/domains/period/range'
import { iso } from '@main/common/cost-reason'
import { HOUR_MS, defaultTimeZone, localYmd, ymdKey } from '@main/common/time'
import { costFigure, distinct, group, type Response } from '@main/domains/sessions/figures'
import { granted } from '@main/domains/settings/consent'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import {
  subagentRunsOfSessions,
  toolErrorCounts,
  toolEventsOfSessions
} from '@main/store/repositories/activity'
import { responsesOfSessions } from '@main/store/repositories/api-messages'
import { tagNamesFor, taskTypeNamesFor } from '@main/store/repositories/labels'
import {
  projectLastActivity,
  projectRollupRows,
  projectSessionFacts,
  projectSessionKeys,
  type ProjectRollupRow,
  type ProjectSessionFactRow
} from '@main/store/repositories/projects'
import type { ProjectListOptions } from './list'
import {
  addUsage,
  changeOf,
  costOf,
  emptyTotals,
  foldByName,
  kindOf,
  nameOf,
  projectIndex,
  tokensOf,
  type ProjectTotals
} from './usage'

export type ProjectDetailOptions = ProjectListOptions

const TOP = 5

/** Returns the validated request (custom range clamped to today), or null for anything else. */
export function parseProjectDetailRequest(
  input: unknown,
  opts: ProjectDetailOptions = {}
): ProjectDetailRequest | null {
  const r = parseInput(projectDetailRequestSchema, input)
  if (r === null) return null
  const selection = parseDashboardRequest(r.selection, opts)
  return selection === null ? null : { selection, project: r.project }
}

// --- pure figures (exported for tests)

/** Folds rollup rows into totals (sessions counted separately). */
function totalsOf(rows: readonly ProjectRollupRow[], name = ''): ProjectTotals {
  const t = emptyTotals(name)
  for (const r of rows) addUsage(t, r)
  t.sessions = new Set(rows.map((r) => r.session_id)).size
  return t
}

const tokensByKind = (t: ProjectTotals): ProjectTokens => ({
  input: t.ti,
  output: t.tout,
  cacheRead: t.tcr,
  cacheWrite: t.tcc,
  total: tokensOf(t)
})

/** cache read ÷ (input + cache read + cache write); null when one is unknown or the sum is 0. */
export function cacheHitRate(
  input: number | null,
  cacheRead: number | null,
  cacheWrite: number | null
): number | null {
  if (input === null || cacheRead === null || cacheWrite === null) return null
  const sum = input + cacheRead + cacheWrite
  return sum > 0 ? cacheRead / sum : null
}

/** Mean of rated sessions only; `of` counts every session. */
function ratingOf(facts: readonly (ProjectSessionFactRow | undefined)[]): ProjectRating {
  const rated = facts.flatMap((f) => (f?.rating == null ? [] : [f.rating]))
  return {
    avg: rated.length > 0 ? rated.reduce((a, b) => a + b, 0) / rated.length : null,
    rated: rated.length,
    of: facts.length
  }
}

/**
 * PD12: cost ÷ measure over sessions started in the range that have both a whole-session cost and the
 * measure. `per` converts the summed measure to units (hours, hundreds of lines).
 */
export function unitCost(
  facts: readonly ProjectSessionFactRow[],
  measure: (f: ProjectSessionFactRow) => number | null,
  per: number
): ProjectUnitCost {
  let cost = 0
  let sum = 0
  let sessions = 0
  for (const f of facts) {
    const m = measure(f)
    if (f.cost === null || m === null) continue
    cost += f.cost
    sum += m
    sessions++
  }
  return sum > 0
    ? { microUsd: Math.round(cost / (sum / per)), sessions }
    : { microUsd: null, sessions, reason: 'no_measure' }
}

const apiMs = (f: ProjectSessionFactRow): number | null => f.api_ms
const linesChanged = (f: ProjectSessionFactRow): number | null =>
  f.lines_added === null || f.lines_removed === null ? null : f.lines_added + f.lines_removed

function errorRate(te: { n: number; errs: number | null }): ProjectErrorRate {
  const errored = te.errs ?? 0
  return te.n > 0
    ? { value: errored / te.n, toolCalls: te.n, errored }
    : { value: null, toolCalls: 0, errored: 0, reason: 'no_tool_calls' }
}

/** Cost highest first, then rows whose cost is null, then name. */
const byCostThenName = <T extends { cost: { microUsd: number | null } }>(
  name: (r: T) => string
): ((a: T, b: T) => number) => {
  return (a, b) =>
    (a.cost.microUsd === null ? 1 : 0) - (b.cost.microUsd === null ? 1 : 0) ||
    (b.cost.microUsd ?? 0) - (a.cost.microUsd ?? 0) ||
    name(a).localeCompare(name(b))
}

/** Priced cost per bucket, split by model ordered by cost (PD3 buckets, local time). */
function costSeries(
  rows: readonly ProjectRollupRow[],
  bounds: Bounds,
  tz: string
): ProjectDetail['costSeries'] {
  const keys = bucketKeys(bounds, tz)
  const modelCost = new Map<string, number | null>()
  const cells = new Map<string, Map<string, number>>()
  for (const r of rows) {
    if (!modelCost.has(r.model)) modelCost.set(r.model, null)
    if (r.cost === null) continue
    modelCost.set(r.model, (modelCost.get(r.model) ?? 0) + r.cost)
    const k = keys.keyOf(Date.parse(r.h))
    const cell = cells.get(k) ?? new Map<string, number>()
    cell.set(r.model, (cell.get(r.model) ?? 0) + r.cost)
    cells.set(k, cell)
  }
  const models = [...modelCost]
    .sort(
      ([a, x], [b, y]) =>
        (x === null ? 1 : 0) - (y === null ? 1 : 0) || (y ?? 0) - (x ?? 0) || a.localeCompare(b)
    )
    .map(([m]) => m)
  const buckets: ProjectCostBucket[] = buildBuckets(bounds, tz).map((start) => {
    const cell = cells.get(keys.keyAt(start))
    const byModel = models.map((m) => cell?.get(m) ?? null)
    const priced = byModel.filter((v): v is number => v !== null)
    return {
      bucketStart: iso(start),
      microUsd: priced.length > 0 ? priced.reduce((a, b) => a + b, 0) : null,
      byModel
    }
  })
  return { models, buckets }
}

function modelRows(rows: readonly ProjectRollupRow[], total: number | null): ProjectModelRow[] {
  return [...group(rows, (r) => r.model)]
    .map(([model, list]): ProjectModelRow => {
      const t = totalsOf(list)
      const cost = costOf(t)
      const tokens = tokensByKind(t)
      return {
        model,
        cost,
        share: cost.microUsd !== null && total !== null && total > 0 ? cost.microUsd / total : null,
        tokens,
        cacheHitRate: cacheHitRate(t.ti, t.tcr, t.tcc),
        microUsdPerMTokens:
          cost.microUsd !== null && tokens.total !== null && tokens.total > 0
            ? (cost.microUsd * 1_000_000) / tokens.total
            : null
      }
    })
    .sort(byCostThenName((r) => r.model))
}

interface SessionFigures {
  id: string
  totals: ProjectTotals
  fact: ProjectSessionFactRow | undefined
  taskTypes: string[]
  tags: string[]
}

function sessionRow(s: SessionFigures): ProjectSessionRow {
  return {
    sessionId: s.id,
    title: s.fact?.title ?? null,
    startedAt: s.fact?.started_at ?? null,
    task: s.fact?.task ?? null,
    taskTypes: s.taskTypes,
    tags: s.tags,
    rating: s.fact?.rating ?? null,
    cost: costOf(s.totals),
    tokens: tokensOf(s.totals),
    tokensByKind: tokensByKind(s.totals)
  }
}

/** Newest start first, unknown start last, then id. */
const newestFirst = (a: ProjectSessionRow, b: ProjectSessionRow): number =>
  (a.startedAt === null ? 1 : 0) - (b.startedAt === null ? 1 : 0) ||
  (b.startedAt ?? '').localeCompare(a.startedAt ?? '') ||
  a.sessionId.localeCompare(b.sessionId)

/** Top sessions by in-range cost, null cost last, then newest first. */
export function topSessions(rows: readonly ProjectSessionRow[], n = TOP): ProjectSessionRow[] {
  return [...rows]
    .sort(
      (a, b) =>
        (a.cost.microUsd === null ? 1 : 0) - (b.cost.microUsd === null ? 1 : 0) ||
        (b.cost.microUsd ?? 0) - (a.cost.microUsd ?? 0) ||
        newestFirst(a, b)
    )
    .slice(0, n)
}

/**
 * One row per value (null = None). A session adds its in-range totals to each of its values, so with
 * several values per session the rows can add up to more than the project. None only when used.
 */
export function breakdown(
  sessions: readonly SessionFigures[],
  valuesOf: (s: SessionFigures) => readonly string[]
): ProjectBreakdownRow[] {
  const acc = new Map<string | null, SessionFigures[]>()
  for (const s of sessions) {
    const values = valuesOf(s)
    for (const v of values.length > 0 ? values : [null]) {
      const list = acc.get(v) ?? []
      list.push(s)
      acc.set(v, list)
    }
  }
  const rows = [...acc].map(([name, list]): ProjectBreakdownRow => {
    const t = emptyTotals(name ?? '')
    for (const s of list) addUsage(t, s.totals)
    return {
      name,
      sessions: list.length,
      cost: costOf(t),
      tokens: tokensOf(t),
      rating: ratingOf(list.map((s) => s.fact))
    }
  })
  const named = rows.filter((r) => r.name !== null).sort(byCostThenName((r) => r.name ?? ''))
  return [...named, ...rows.filter((r) => r.name === null)]
}

/**
 * Skills and subagents (PD13). Attribution runs over each whole session, because a run's parent call can be
 * outside the range; then only responses whose rollup hour is in [lo, hi] count, and calls made by them.
 */
function skillsAndSubagents(
  db: Database.Database,
  ids: readonly string[],
  p: { lo: string; hi: string }
): { skills: ProjectSkillRow[]; subagents: ProjectSubagentRow[] } {
  const responses = group(responsesOfSessions(db, ids), (r) => r.session_id)
  const tools = group(toolEventsOfSessions(db, ids), (t) => t.session_id)
  const runs = group(subagentRunsOfSessions(db, ids), (r) => r.session_id)
  const inRange = (r: Response): boolean => {
    const h = r.occurred_at === null ? null : hourOf(r.occurred_at)
    return h !== null && h >= p.lo && h <= p.hi
  }

  const skills = new Map<string, { uses: number; sessions: Set<string>; rows: Response[] }>()
  const skillAcc = (name: string): { uses: number; sessions: Set<string>; rows: Response[] } => {
    let s = skills.get(name)
    if (s === undefined) skills.set(name, (s = { uses: 0, sessions: new Set(), rows: [] }))
    return s
  }
  const runTypes = new Map<string | null, number>()

  for (const id of ids) {
    const rs = (responses.get(id) ?? []) as Response[]
    const ts = tools.get(id) ?? []
    const rn = runs.get(id) ?? []
    const skillOf = attributeSkills(
      rs.map((r) => ({ messageId: r.message_id, agentId: r.agent_id, skill: r.skill })),
      rn.map((r) => ({ agentId: r.agent_id, toolUseId: r.tool_use_id })),
      new Map(ts.map((t) => [t.tool_use_id, t.message_id]))
    )
    const kept = rs.filter(inRange)
    const keptIds = new Set(kept.map((r) => r.message_id))

    for (const r of kept) {
      const skill = skillOf.get(r.message_id) ?? null
      if (skill === null) continue
      const s = skillAcc(skill)
      s.rows.push(r)
      s.sessions.add(id)
    }
    const attributed = new Set(distinct([...skillOf.values()]))
    const calls = ts
      .filter((t) => t.skill_name !== null && keptIds.has(t.message_id))
      .map((t) => t.skill_name as string)
    const matched = matchCalledSkills(calls, attributed)
    for (const c of calls) {
      const s = skillAcc(matched.get(c) ?? c)
      s.uses++
      s.sessions.add(id)
    }

    const keptAgents = new Set(distinct(kept.map((r) => r.agent_id)))
    for (const run of rn) {
      if (!keptAgents.has(run.agent_id)) continue
      runTypes.set(run.agent_type, (runTypes.get(run.agent_type) ?? 0) + 1)
    }
  }

  const skillRows = [...skills]
    .map(([skill, s]): ProjectSkillRow => {
      const cost: Figure<number> =
        s.rows.length === 0
          ? { value: null, label: 'estimated', reason: 'no_responses' }
          : costFigure(s.rows)
      return { skill, uses: s.uses, sessions: s.sessions.size, cost }
    })
    .sort(
      (a, b) =>
        b.uses - a.uses ||
        (b.cost.value ?? -1) - (a.cost.value ?? -1) ||
        a.skill.localeCompare(b.skill)
    )
    .slice(0, TOP)

  const subagents = [...runTypes]
    .map(([type, n]): ProjectSubagentRow => ({ type, runs: n }))
    .sort(
      (a, b) =>
        b.runs - a.runs ||
        (a.type === null ? 1 : 0) - (b.type === null ? 1 : 0) ||
        (a.type ?? '').localeCompare(b.type ?? '')
    )
  return { skills: skillRows, subagents }
}

/** Names per session id from a (session_id, name) reader; nothing read for no ids. */
function namesBySession(
  db: Database.Database,
  ids: string[],
  read: (db: Database.Database, ids: string[]) => { session_id: string; name: string }[]
): Map<string, string[]> {
  const out = new Map<string, string[]>()
  if (ids.length === 0) return out
  for (const r of read(db, ids)) out.set(r.session_id, [...(out.get(r.session_id) ?? []), r.name])
  return out
}

/** The detail of one project, or null when no project has that name (ignoring case). */
export function projectDetail(
  db: Database.Database,
  selection: DashboardSelection,
  project: string,
  opts: ProjectDetailOptions = {}
): ProjectDetail | null {
  const key = project.toLowerCase()
  const entry = projectIndex(db).get(key)
  if (entry === undefined) return null

  const tz = opts.timeZone ?? defaultTimeZone()
  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const bounds = resolveBounds(db, selection, nowMs, tz)
  // Rollup hours are attributed by their hour_start instant: [from, to], as on the list and the Overview.
  const p = { lo: bounds.fromMs === null ? '' : iso(bounds.fromMs), hi: iso(bounds.toMs) }
  const prevP = previousPeriod(selection, bounds)

  const ids = projectSessionKeys(db)
    .filter((r) => nameOf(r).toLowerCase() === key)
    .map((r) => r.session_id)

  const activity = foldByName(
    projectLastActivity(db).filter((r) => nameOf(r).toLowerCase() === key),
    (name) => ({ name, first: null as string | null, last: null as string | null }),
    (acc, r) => {
      if (acc.first === null || r.first < acc.first) acc.first = r.first
      if (acc.last === null || r.last > acc.last) acc.last = r.last
    }
  ).get(key)

  const rows = ids.length === 0 ? [] : projectRollupRows(db, { ids, ...p })
  const base: ProjectDetail = {
    name: entry.name,
    kind: kindOf(key, entry),
    range: rangeInfo(selection, bounds, tz),
    firstActivity: activity?.first ?? null,
    lastActivity: activity?.last ?? null,
    headline: null,
    costSeries: costSeries([], bounds, tz),
    byModel: [],
    byTask: [],
    byTaskType: [],
    byTag: [],
    topSessions: [],
    skills: [],
    subagents: [],
    sessions: []
  }
  if (rows.length === 0) return base

  // --- headline
  const totals = totalsOf(rows, entry.name)
  const prev =
    prevP === null
      ? null
      : new Map([[key, totalsOf(projectRollupRows(db, { ids, ...prevP }), entry.name)]])
  const cost = costOf(totals)
  const inRangeIds = [...new Set(rows.map((r) => r.session_id))]
  const facts = new Map(projectSessionFacts(db, ids).map((f) => [f.session_id, f]))
  const fromMs = bounds.fromMs === null || selection.range === 'all' ? -Infinity : bounds.fromMs
  const started = [...facts.values()].filter((f) => {
    const t = f.started_at === null ? NaN : Date.parse(f.started_at)
    return !Number.isNaN(t) && t >= fromMs && t <= bounds.toMs
  })

  const headline: ProjectHeadline = {
    cost,
    change: changeOf(totals, prev, key),
    tokens: tokensByKind(totals),
    sessions: totals.sessions,
    activeDays: new Set(rows.map((r) => ymdKey(localYmd(Date.parse(r.h), tz)))).size,
    avgCostPerSession: cost.microUsd === null ? null : Math.round(cost.microUsd / totals.sessions),
    rating: ratingOf(inRangeIds.map((id) => facts.get(id))),
    errorRate: errorRate(toolErrorCounts(db, p, ids)),
    cacheHitRate: cacheHitRate(totals.ti, totals.tcr, totals.tcc),
    costPerActiveHour: unitCost(started, apiMs, HOUR_MS),
    costPer100Lines: unitCost(started, linesChanged, 100)
  }

  // --- per session (in-range figures, PD10)
  const typesOf = namesBySession(db, inRangeIds, taskTypeNamesFor)
  const tagsOf = namesBySession(db, inRangeIds, tagNamesFor)
  const bySession = group(rows, (r) => r.session_id)
  const figures: SessionFigures[] = inRangeIds.map((id) => ({
    id,
    totals: totalsOf(bySession.get(id) ?? []),
    fact: facts.get(id),
    taskTypes: typesOf.get(id) ?? [],
    tags: tagsOf.get(id) ?? []
  }))
  const sessionRows = figures.map(sessionRow).sort(newestFirst)

  return {
    ...base,
    headline,
    costSeries: costSeries(rows, bounds, tz),
    byModel: modelRows(rows, cost.microUsd),
    byTask: breakdown(figures, (s) => (s.fact?.task == null ? [] : [s.fact.task])),
    byTaskType: breakdown(figures, (s) => s.taskTypes),
    byTag: breakdown(figures, (s) => s.tags),
    topSessions: topSessions(sessionRows),
    ...skillsAndSubagents(db, inRangeIds, p),
    sessions: sessionRows
  }
}

/**
 * Refuses unless consent is granted (typed result, checked before parsing). Validates the untrusted
 * request, then reads on the read connection. `not_found` when no project has the name (PD7).
 */
export function getProjectDetail(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  opts: ProjectDetailOptions = {}
): ProjectDetailResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const request = parseProjectDetailRequest(input, opts)
  if (request === null) throw new Error('Invalid projects request')
  const data = projectDetail(db, request.selection, request.project, opts)
  return data === null ? { ok: false, error: 'not_found' } : { ok: true, data }
}
