// Range resolution shared by the Overview and Projects: bounds, buckets and cost reasons.
// Pure apart from the first-rollup-hour read. Money is integer micro-dollars; NULL means "not available".
import type Database from 'better-sqlite3'
import { firstRollupHour } from '@main/store/repositories/rollups'
import type { DashboardRangeInfo, DashboardSelection, NullReason } from '@shared/ipc-contract'
import {
  HOUR_MS,
  addDays,
  dayDiff,
  localMidnight,
  localYmd,
  parseYmd,
  weekStart,
  ymdKey,
  type Ymd
} from './time'

export const MAX_DAILY_SPAN_DAYS = 120

export const iso = (ms: number): string => new Date(ms).toISOString()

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

export interface Bounds {
  fromMs: number | null
  toMs: number
  granularity: 'hour' | 'day' | 'week'
}

export function resolveBounds(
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
  const row = { first: firstRollupHour(db) }
  const first = row.first === null ? NaN : Date.parse(row.first)
  if (Number.isNaN(first)) return { fromMs: null, toMs: nowMs, granularity: 'day' }
  const span = dayDiff(localYmd(first, tz), today) + 1
  return {
    fromMs: first,
    toMs: nowMs,
    granularity: span <= MAX_DAILY_SPAN_DAYS ? 'day' : 'week'
  }
}

/** The range as the renderer sees it. */
export function rangeInfo(
  selection: DashboardSelection,
  bounds: Bounds,
  tz: string
): DashboardRangeInfo {
  return {
    id: selection.range,
    fromIso: bounds.fromMs === null ? null : iso(bounds.fromMs),
    toIso: iso(bounds.toMs),
    granularity: bounds.granularity,
    timeZone: tz
  }
}

export function bucketKeys(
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

export function buildBuckets(b: Bounds, tz: string): number[] {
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

/**
 * The period of the same length that ends the moment the range starts, as inclusive rollup bounds
 * ([lo, from − 1 ms]). The range is inclusive at millisecond grain, so its length is to − from + 1.
 * Null for All history (there is no earlier period) or when nothing is rolled up.
 */
export function previousPeriod(
  selection: DashboardSelection,
  b: Bounds
): { lo: string; hi: string } | null {
  if (selection.range === 'all' || b.fromMs === null) return null
  const len = b.toMs - b.fromMs + 1
  return { lo: iso(b.fromMs - len), hi: iso(b.fromMs - 1) }
}
