// Read-only dashboard aggregation. Pure: takes a better-sqlite3 connection, a clock and a time zone.
// All SQL uses bound parameters. Money is integer micro-dollars; NULL means "not available", never 0.
import type Database from 'better-sqlite3'
import { toolErrorCounts } from '@main/store/repositories/activity'
import { hasMessages } from '@main/store/repositories/api-messages'
import {
  costPerHour,
  rollupTotals,
  tokenTotals,
  usageByModel
} from '@main/store/repositories/rollups'
import { dashboardSelectionSchema } from '@shared/contract/dashboard.schema'
import { parseInput } from '@shared/parse-input'
import { usageByProject } from '@main/domains/projects/usage'
import type { PricingService } from '@main/domains/pricing/service'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import type {
  DashboardData,
  DashboardModelRow,
  DashboardPoint,
  DashboardResult,
  DashboardProjectShare,
  DashboardSelection,
  DashboardTokenSlice
} from '@shared/ipc-contract'
import { bucketKeys, buildBuckets, costReason, iso, rangeInfo, resolveBounds } from './range'
import { dayDiff, defaultTimeZone, formatYmd, localYmd, parseYmd } from './time'

const TOP_PROJECTS = 8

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
  const selection = parseInput(dashboardSelectionSchema, input)
  if (selection === null || selection.range !== 'custom') return selection
  const from = parseYmd(selection.from)
  const to = parseYmd(selection.to)
  if (from === null || to === null) return null
  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const today = localYmd(nowMs, opts.timeZone ?? defaultTimeZone())
  if (dayDiff(from, today) < 0) return null
  return {
    range: 'custom',
    from: formatYmd(from),
    to: formatYmd(dayDiff(today, to) > 0 ? today : to)
  }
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
  for (const r of costPerHour(db, p)) {
    const k = keys.keyOf(Date.parse(r.h))
    sums.set(k, (sums.get(k) ?? 0) + r.cost)
  }
  const points: DashboardPoint[] = buildBuckets(bounds, tz).map((start) => ({
    bucketStart: iso(start),
    microUsd: sums.get(keys.keyAt(start)) ?? null
  }))

  // --- activity in range
  const tot = rollupTotals(db, p)
  const spendReason = costReason(tot)
  const spend = {
    microUsd: tot.cost,
    label: 'estimated' as const,
    sessionCount: tot.costSessions,
    unpricedCount: tot.unpriced,
    incompleteCount: tot.incomplete,
    ...(spendReason ? { reason: spendReason } : {})
  }

  // --- projects: by Project label, the same figures as the Projects list
  const usage = usageByProject(db, p)
  const projectTotals = new Map<string, number>()
  for (const t of usage.values()) if (t.cost !== null) projectTotals.set(t.name, t.cost)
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
  const byModel = usageByModel(db, p)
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
  const tk = tokenTotals(db, p)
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
  const te = toolErrorCounts(db, p)

  return {
    range: rangeInfo(selection, bounds, tz),
    headline: {
      spend,
      sessions: { value: tot.sessions, label: 'measured' },
      projects: { value: usage.size, label: 'measured' },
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

/**
 * Refuses unless consent is granted (typed result, not a throw). Validates the untrusted
 * request and aggregates on the read connection. Still throws on a bad range. Adds whether
 * stored costs are out of date with the current prices, so the Overview can say so.
 */
export function getDashboard(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  pricing: Pick<PricingService, 'costState'>
): DashboardResult {
  if (settings.getConsentState().status !== 'granted') return { ok: false, error: 'no_consent' }
  const selection = parseDashboardRequest(input)
  if (selection === null) throw new Error('Invalid dashboard range')
  const data = getDashboardData(db, selection)
  return { ok: true, data: { ...data, costsStale: pricing.costState(hasMessages(db)) === 'stale' } }
}
