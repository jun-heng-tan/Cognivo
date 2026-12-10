// Read-only dashboard aggregation. Pure: takes a better-sqlite3 connection, a clock and a time zone.
// All SQL uses bound parameters. Money is integer micro-dollars; NULL means "not available", never 0.
import type Database from 'better-sqlite3'
import type {
  DashboardData,
  DashboardModelRow,
  DashboardPoint,
  DashboardProjectShare,
  DashboardRangeId,
  DashboardSelection,
  DashboardTokenSlice,
  NullReason
} from '../../shared/ipc-contract'
import { DASHBOARD_RANGES } from '../../shared/ipc-contract'
import {
  HOUR_MS,
  addDays,
  dayDiff,
  defaultTimeZone,
  formatYmd,
  localMidnight,
  localYmd,
  parseYmd,
  weekStart,
  ymdKey,
  type Ymd
} from './time'

const TOP_PROJECTS = 8
const MAX_DAILY_SPAN_DAYS = 120

export interface DashboardOptions {
  now?: () => Date
  timeZone?: string
}

/**
 * Returns the validated selection, or null for anything else. A custom span must be two real
 * calendar days with from <= to and from not after today; a `to` after today is clamped to today.
 */
export function parseDashboardRequest(
  input: unknown,
  opts: DashboardOptions = {}
): DashboardSelection | null {
  if (typeof input !== 'object' || input === null) return null
  const { range, from, to } = input as { range?: unknown; from?: unknown; to?: unknown }
  if (typeof range === 'string' && (DASHBOARD_RANGES as readonly string[]).includes(range)) {
    return { range: range as DashboardRangeId }
  }
  if (range !== 'custom') return null
  const f = parseYmd(from)
  const t = parseYmd(to)
  if (f === null || t === null || dayDiff(f, t) < 0) return null
  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const today = localYmd(nowMs, opts.timeZone ?? defaultTimeZone())
  if (dayDiff(f, today) < 0) return null
  return { range: 'custom', from: formatYmd(f), to: formatYmd(dayDiff(today, t) > 0 ? today : t) }
}

/** Last path segment only; never the full path. */
export function projectName(cwd: string | null): string {
  if (cwd === null) return 'Unknown'
  const seg = cwd.split(/[\\/]+/).filter((s) => s.length > 0)
  return seg.length > 0 ? seg[seg.length - 1]! : 'Unknown'
}

const iso = (ms: number): string => new Date(ms).toISOString()

/**
 * Why a summed cost is null: no rollup rows, an unpriced model, missing token counts, or rows not
 * priced at all (the price list did not load). Undefined when the cost has a value.
 */
export function costReason(r: {
  n: number
  cost: number | null
  unpriced: number
  incomplete: number
}): NullReason | undefined {
  if (r.cost !== null) return undefined
  if (r.n === 0) return 'no_usage'
  if (r.unpriced > 0) return 'unpriced'
  if (r.incomplete > 0) return 'incomplete'
  return 'pricing_unavailable'
}

interface Bounds {
  fromMs: number | null
  toMs: number
  granularity: 'hour' | 'day' | 'week'
}

function resolveBounds(
  db: Database.Database,
  selection: DashboardSelection,
  nowMs: number,
  tz: string
): Bounds {
  const today = localYmd(nowMs, tz)
  if (selection.range === 'custom') {
    const from = parseYmd(selection.from)
    const to = parseYmd(selection.to)
    if (from === null || to === null) throw new Error('Invalid custom range')
    const span = dayDiff(from, to) + 1
    return {
      fromMs: localMidnight(from, tz),
      // End of the last day, or now when the span ends today.
      toMs: Math.min(nowMs, localMidnight(addDays(to, 1), tz) - 1),
      granularity: span === 1 ? 'hour' : span <= MAX_DAILY_SPAN_DAYS ? 'day' : 'week'
    }
  }
  const range = selection.range
  if (range === 'today')
    return { fromMs: localMidnight(today, tz), toMs: nowMs, granularity: 'hour' }
  if (range === '7d' || range === '30d') {
    const n = range === '7d' ? 7 : 30
    return { fromMs: localMidnight(addDays(today, -(n - 1)), tz), toMs: nowMs, granularity: 'day' }
  }
  const row = db.prepare('SELECT MIN(hour_start) AS first FROM usage_rollup').get() as {
    first: string | null
  }
  const first = row.first === null ? NaN : Date.parse(row.first)
  if (Number.isNaN(first)) return { fromMs: null, toMs: nowMs, granularity: 'day' }
  const span = dayDiff(localYmd(first, tz), today) + 1
  return {
    fromMs: first,
    toMs: nowMs,
    granularity: span <= MAX_DAILY_SPAN_DAYS ? 'day' : 'week'
  }
}

function bucketKeys(
  b: Bounds,
  tz: string
): { keyOf: (ms: number) => string; keyAt: (ms: number) => string } {
  if (b.granularity === 'hour') return { keyOf: String, keyAt: String }
  const unit = (ms: number): Ymd => {
    const d = localYmd(ms, tz)
    return b.granularity === 'week' ? weekStart(d) : d
  }
  const key = (ms: number): string => ymdKey(unit(ms))
  return { keyOf: key, keyAt: key }
}

function buildBuckets(b: Bounds, tz: string): number[] {
  if (b.fromMs === null) return []
  if (b.granularity === 'hour') {
    const out: number[] = []
    const start = Math.ceil(b.fromMs / HOUR_MS) * HOUR_MS
    for (let t = start; t <= b.toMs; t += HOUR_MS) out.push(t)
    return out
  }
  const step = b.granularity === 'week' ? 7 : 1
  const out: number[] = []
  let cur = localYmd(b.fromMs, tz)
  if (b.granularity === 'week') cur = weekStart(cur)
  const last = localYmd(b.toMs, tz)
  while (dayDiff(cur, last) >= 0) {
    out.push(localMidnight(cur, tz))
    cur = addDays(cur, step)
  }
  return out
}

export function getDashboardData(
  db: Database.Database,
  selection: DashboardSelection,
  opts: DashboardOptions = {}
): DashboardData {
  const tz = opts.timeZone ?? defaultTimeZone()
  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const bounds = resolveBounds(db, selection, nowMs, tz)
  const fromIso = bounds.fromMs === null ? null : iso(bounds.fromMs)
  const toIso = iso(bounds.toMs)
  // Rollup hours are attributed by their hour_start instant: [from, to].
  const lo = fromIso ?? ''
  const hi = toIso
  const p = { lo, hi }

  // --- cost: derived per message, summed straight from the rollup (NULL when nothing in the bucket is priced)
  const keys = bucketKeys(bounds, tz)
  const sums = new Map<string, number>()
  for (const r of db
    .prepare(
      `SELECT hour_start AS h, SUM(cost_micro_usd) AS cost FROM usage_rollup
       WHERE hour_start >= @lo AND hour_start <= @hi AND cost_micro_usd IS NOT NULL GROUP BY hour_start`
    )
    .all(p) as { h: string; cost: number }[]) {
    const k = keys.keyOf(Date.parse(r.h))
    sums.set(k, (sums.get(k) ?? 0) + r.cost)
  }
  const points: DashboardPoint[] = buildBuckets(bounds, tz).map((start) => ({
    bucketStart: iso(start),
    microUsd: sums.get(keys.keyAt(start)) ?? null
  }))

  // --- activity in range
  const tot = db
    .prepare(
      `SELECT COUNT(*) AS n, COUNT(DISTINCT session_id) AS sessions,
              SUM(cost_micro_usd) AS cost,
              COUNT(DISTINCT CASE WHEN cost_micro_usd IS NOT NULL THEN session_id END) AS costSessions,
              COALESCE(SUM(unpriced_count), 0) AS unpriced, COALESCE(SUM(incomplete_count), 0) AS incomplete
       FROM usage_rollup WHERE hour_start >= @lo AND hour_start <= @hi`
    )
    .get(p) as {
    n: number
    sessions: number
    cost: number | null
    costSessions: number
    unpriced: number
    incomplete: number
  }
  const spendReason = costReason(tot)
  const spend = {
    microUsd: tot.cost,
    label: 'estimated' as const,
    sessionCount: tot.costSessions,
    unpricedCount: tot.unpriced,
    incompleteCount: tot.incomplete,
    ...(spendReason ? { reason: spendReason } : {})
  }

  // --- projects
  const allProjects = new Set<string>()
  for (const r of db
    .prepare(
      `SELECT DISTINCT s.cwd AS cwd FROM usage_rollup u JOIN sessions s ON s.session_id = u.session_id
       WHERE u.hour_start >= @lo AND u.hour_start <= @hi AND s.cwd IS NOT NULL`
    )
    .all(p) as { cwd: string }[]) {
    allProjects.add(projectName(r.cwd))
  }
  const projectTotals = new Map<string, number>()
  for (const r of db
    .prepare(
      `SELECT s.cwd AS cwd, SUM(u.cost_micro_usd) AS cost FROM usage_rollup u
       JOIN sessions s ON s.session_id = u.session_id
       WHERE u.hour_start >= @lo AND u.hour_start <= @hi AND u.cost_micro_usd IS NOT NULL GROUP BY s.cwd`
    )
    .all(p) as { cwd: string | null; cost: number }[]) {
    const name = projectName(r.cwd)
    projectTotals.set(name, (projectTotals.get(name) ?? 0) + r.cost)
  }
  const ranked = [...projectTotals.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  )
  const projTotal = ranked.reduce((a, [, v]) => a + v, 0)
  const shareOf = (v: number): number => (projTotal > 0 ? v / projTotal : 0)
  const byProject: DashboardProjectShare[] = ranked.slice(0, TOP_PROJECTS).map(([name, v]) => ({
    name,
    microUsd: v,
    share: shareOf(v),
    label: 'estimated'
  }))
  if (ranked.length > TOP_PROJECTS) {
    const rest = ranked.slice(TOP_PROJECTS).reduce((a, [, v]) => a + v, 0)
    byProject.push({ name: 'Other', microUsd: rest, share: shareOf(rest), label: 'estimated' })
  }

  // --- models (tokens, requests and derived cost from the rollup)
  const byModel = (
    db
      .prepare(
        `SELECT model_key AS model, COUNT(*) AS n, SUM(request_count) AS reqs,
                COUNT(DISTINCT session_id) AS sessions,
                SUM(input_tokens) AS ti, SUM(output_tokens) AS [to],
                SUM(cache_read_tokens) AS tr, SUM(cache_creation_tokens) AS tc, SUM(cost_micro_usd) AS cost,
                SUM(unpriced_count) AS unpriced, SUM(incomplete_count) AS incomplete
         FROM usage_rollup WHERE hour_start >= @lo AND hour_start <= @hi GROUP BY model_key`
      )
      .all(p) as {
      model: string
      n: number
      reqs: number
      sessions: number
      ti: number | null
      to: number | null
      tr: number | null
      tc: number | null
      cost: number | null
      unpriced: number
      incomplete: number
    }[]
  )
    .map((r): DashboardModelRow => {
      const cost = r.cost
      const reason = costReason(r)
      return {
        model: r.model,
        microUsd: cost,
        requests: r.reqs,
        label: 'estimated',
        sessions: r.sessions,
        avgMicroUsdPerSession:
          cost !== null && r.sessions > 0 ? Math.round(cost / r.sessions) : null,
        ...(reason ? { reason } : {}),
        tokens: { input: r.ti, output: r.to, cache_read: r.tr, cache_creation: r.tc }
      }
    })
    .sort(
      (a, b) =>
        (a.microUsd === null ? 1 : 0) - (b.microUsd === null ? 1 : 0) ||
        (b.microUsd ?? 0) - (a.microUsd ?? 0) ||
        a.model.localeCompare(b.model)
    )

  // --- token mix
  const tk = db
    .prepare(
      `SELECT SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cache_creation_tokens) AS cc,
              SUM(cache_read_tokens) AS cr
       FROM usage_rollup WHERE hour_start >= @lo AND hour_start <= @hi`
    )
    .get(p) as { i: number | null; o: number | null; cc: number | null; cr: number | null }
  const slice = (
    kind: DashboardTokenSlice['kind'],
    tokens: number | null
  ): DashboardTokenSlice => ({ kind, tokens, label: 'measured' })
  const tokenMix: DashboardTokenSlice[] = [
    slice('input', tk.i),
    slice('output', tk.o),
    slice('cache_creation', tk.cc),
    slice('cache_read', tk.cr)
  ]

  // --- tool error rate
  const te = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(is_error) AS errs FROM tool_events
       WHERE is_error IS NOT NULL AND occurred_at IS NOT NULL AND occurred_at >= @lo AND occurred_at <= @hi`
    )
    .get(p) as { n: number; errs: number | null }

  return {
    range: { id: selection.range, fromIso, toIso, granularity: bounds.granularity, timeZone: tz },
    headline: {
      spend,
      sessions: { value: tot.sessions, label: 'measured' },
      projects: { value: allProjects.size, label: 'measured' },
      toolErrorRate: {
        value: te.n > 0 ? (te.errs ?? 0) / te.n : null,
        label: 'measured',
        ...(te.n === 0 ? { reason: 'no_tool_calls' as const } : {}),
        toolCalls: te.n
      }
    },
    points,
    pointsLabel: 'estimated',
    byProject,
    byModel,
    tokenMix,
    // Filled by the IPC handler, which owns the pricing service; this function only reads the database.
    costsStale: false
  }
}
