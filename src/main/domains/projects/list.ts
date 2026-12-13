// Read-only Projects list: one row per Project label for the selected range, with the change against
// the previous period. Pure: takes a better-sqlite3 connection, a clock and a time zone. Logic only; the
// SQL lives in store/repositories/projects.ts. NULL means "not available", never 0. No text is read
// except project names.
import type Database from 'better-sqlite3'
import { projectListRequestSchema } from '@shared/contract/projects.schema'
import type {
  ProjectListPage,
  ProjectListRequest,
  ProjectListResult,
  ProjectRow,
  DashboardSelection
} from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { parseDashboardRequest, type DashboardOptions } from '@main/domains/period/request'
import { previousPeriod, rangeInfo, resolveBounds } from '@main/domains/period/range'
import { iso } from '@main/common/cost-reason'
import { defaultTimeZone, localYmd, ymdKey } from '@main/common/time'
import { granted } from '@main/domains/settings/consent'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import {
  projectHours,
  projectLastActivity,
  projectRatings
} from '@main/store/repositories/projects'
import { anySessions } from '@main/store/repositories/sessions'
import {
  changeOf,
  costOf,
  foldByName,
  kindOf,
  noteProject,
  projectIndex,
  tokensOf,
  usageByProject
} from './usage'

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
  const names = projectIndex(db)
  for (const t of cur.values()) noteProject(names, t.name, 0, false, false)

  const rows: ProjectRow[] = []
  for (const [key, n] of names) {
    const kind = kindOf(key, n)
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
