// Read-only Projects list: one row per Project label for the selected range, with the change against
// the previous period. Pure: takes a better-sqlite3 connection, a clock and a time zone. Logic only; the
// SQL lives in store/repositories/projects.ts. NULL means "not available", never 0. No text is read
// except project names.
import type Database from 'better-sqlite3'
import { projectListRequestSchema } from '@shared/contract/projects.schema'
import type {
  ProjectChange,
  ProjectCost,
  ProjectKind,
  ProjectListPage,
  ProjectListRequest,
  ProjectListResult,
  ProjectRow,
  DashboardSelection,
  NullReason
} from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { parseDashboardRequest, type DashboardOptions } from '@main/domains/dashboard/dashboard'
import {
  costReason,
  iso,
  previousPeriod,
  rangeInfo,
  resolveBounds
} from '@main/domains/dashboard/range'
import { defaultTimeZone, localYmd, ymdKey } from '@main/domains/dashboard/time'
import { granted } from '@main/domains/settings/consent'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import {
  projectCatalog,
  projectHours,
  projectLastActivity,
  projectRatings
} from '@main/store/repositories/projects'
import { unlabelledCwds } from '@main/store/repositories/session-list'
import { anySessions } from '@main/store/repositories/sessions'
import { UNKNOWN_PROJECT, projectName } from './name'
import { foldByName, usageByProject, type ProjectTotals } from './usage'

export type ProjectListOptions = DashboardOptions

/** Returns the validated request (custom range clamped to today), or null for anything else. */
export function parseProjectListRequest(
  input: unknown,
  opts: ProjectListOptions = {}
): ProjectListRequest | null {
  const r = parseInput(projectListRequestSchema, input)
  if (r === null) return null
  const selection = parseDashboardRequest(r.selection, opts)
  return selection === null ? null : { selection }
}

/** Why a cost that has a value is still partial: unpriced messages first, then incomplete ones. */
const partialReason = (t: ProjectTotals): NullReason | undefined =>
  t.unpriced > 0 ? 'unpriced' : t.incomplete > 0 ? 'incomplete' : undefined

function costOf(t: ProjectTotals): ProjectCost {
  const reason = costReason(t) ?? partialReason(t)
  return {
    microUsd: t.cost,
    label: 'estimated',
    unpricedCount: t.unpriced,
    incompleteCount: t.incomplete,
    ...(reason ? { reason } : {})
  }
}

const isPartial = (t: ProjectTotals | undefined): boolean =>
  t !== undefined && (t.unpriced > 0 || t.incomplete > 0)

/**
 * The change against the previous period (spec §7.2). Hidden for All history, when either period is
 * not fully priced (or the current cost is null), and when the previous cost is null or 0.
 */
function changeOf(
  cur: ProjectTotals,
  prev: Map<string, ProjectTotals> | null,
  key: string
): ProjectChange {
  if (prev === null) return { value: null, previousMicroUsd: null, reason: 'all_time' }
  const p = prev.get(key)
  const previousMicroUsd = p?.cost ?? null
  if (cur.cost === null || isPartial(cur) || isPartial(p))
    return { value: null, previousMicroUsd, reason: 'partial' }
  if (previousMicroUsd === null || previousMicroUsd === 0)
    return { value: null, previousMicroUsd, reason: 'no_previous' }
  return { value: (cur.cost - previousMicroUsd) / previousMicroUsd, previousMicroUsd }
}

const tokensOf = (t: ProjectTotals): number | null =>
  t.ti === null || t.tout === null || t.tcr === null || t.tcc === null
    ? null
    : t.ti + t.tout + t.tcr + t.tcc

/** Cost highest first, then rows whose cost is null, then rows without usage; ties by name. */
function compareRows(a: ProjectRow, b: ProjectRow): number {
  const rank = (r: ProjectRow): number => (r.cost === null ? 2 : r.cost.microUsd === null ? 1 : 0)
  return (
    rank(a) - rank(b) ||
    (b.cost?.microUsd ?? 0) - (a.cost?.microUsd ?? 0) ||
    a.name.localeCompare(b.name)
  )
}

export function listProjects(
  db: Database.Database,
  selection: DashboardSelection,
  opts: ProjectListOptions = {}
): ProjectListPage {
  const tz = opts.timeZone ?? defaultTimeZone()
  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const bounds = resolveBounds(db, selection, nowMs, tz)
  // Rollup hours are attributed by their hour_start instant: [from, to], as on the Overview.
  const p = { lo: bounds.fromMs === null ? '' : iso(bounds.fromMs), hi: iso(bounds.toMs) }

  const cur = usageByProject(db, p)
  const prevP = previousPeriod(selection, bounds)
  const prev = prevP === null ? null : usageByProject(db, prevP)

  const days = foldByName(
    projectHours(db, p),
    (name) => ({ name, days: new Set<string>() }),
    (acc, r) => {
      acc.days.add(ymdKey(localYmd(Date.parse(r.h), tz)))
    }
  )
  const ratings = foldByName(
    projectRatings(db, p),
    (name) => ({ name, of: 0, rated: 0, sum: 0 }),
    (acc, r) => {
      acc.of += r.of
      acc.rated += r.rated
      acc.sum += r.ratingSum ?? 0
    }
  )
  const last = foldByName(
    projectLastActivity(db),
    (name) => ({ name, last: null as string | null }),
    (acc, r) => {
      if (acc.last === null || r.last > acc.last) acc.last = r.last
    }
  )

  // Every project: labels (kept ones included), folder names of unlabelled sessions, and anything with usage.
  const names = new Map<string, { name: string; sessions: number; nullCwd: boolean }>()
  const note = (name: string, sessions: number, nullCwd: boolean, isLabel: boolean): void => {
    const key = name.toLowerCase()
    const had = names.get(key)
    if (had === undefined) names.set(key, { name, sessions, nullCwd })
    else {
      had.sessions += sessions
      had.nullCwd ||= nullCwd
      if (isLabel) had.name = name
    }
  }
  for (const r of projectCatalog(db)) note(r.name, r.sessions, r.nullCwd === 1, true)
  for (const cwd of unlabelledCwds(db)) note(projectName(cwd), 1, cwd === null, false)
  for (const t of cur.values()) note(t.name, 0, false, false)

  const rows: ProjectRow[] = []
  for (const [key, n] of names) {
    const kind: ProjectKind =
      n.sessions === 0
        ? 'unused'
        : key === UNKNOWN_PROJECT.toLowerCase() && n.nullCwd
          ? 'unknown'
          : 'normal'
    const t = cur.get(key)
    const lastActivity = last.get(key)?.last ?? null
    if (t === undefined) {
      rows.push({
        name: n.name,
        kind,
        cost: null,
        change: null,
        tokens: null,
        sessions: null,
        activeDays: null,
        lastActivity,
        rating: null
      })
      continue
    }
    const r = ratings.get(key)
    rows.push({
      name: n.name,
      kind,
      cost: costOf(t),
      change: changeOf(t, prev, key),
      tokens: tokensOf(t),
      sessions: t.sessions,
      activeDays: days.get(key)?.days.size ?? 0,
      lastActivity,
      rating: {
        avg: r !== undefined && r.rated > 0 ? r.sum / r.rated : null,
        rated: r?.rated ?? 0,
        of: r?.of ?? t.sessions
      }
    })
  }
  rows.sort(compareRows)

  return { range: rangeInfo(selection, bounds, tz), hasSessions: anySessions(db), rows }
}

/**
 * Refuses unless consent is granted (typed result, checked before parsing). Validates the untrusted
 * request and aggregates on the read connection. Throws a fixed message on invalid input.
 */
export function getProjectList(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  opts: ProjectListOptions = {}
): ProjectListResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const request = parseProjectListRequest(input, opts)
  if (request === null) throw new Error('Invalid projects request')
  return { ok: true, data: listProjects(db, request.selection, opts) }
}
