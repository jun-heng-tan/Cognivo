// Decides which sessions have stale derived data and recomputes them: the sessions written by this run plus
// any that "have messages but no metrics or rollup rows".
import type Database from 'better-sqlite3'
import type { EffectivePricing } from '@shared/pricing'
import { incompleteSessionIds } from '@main/store/repositories/sessions'
import { priceSessionMessages } from './price-job'
import { recomputeSessionMetrics } from './session-metrics-job'
import { recomputeUsageRollup } from './usage-rollup-job'

export interface RecomputeStaleOptions {
  /** Sessions written by this run. null means "unknown, too many": recompute all. */
  touchedSessionIds?: readonly string[] | null
  now: string
  /** Prices to apply to uncosted messages; null/omitted skips pricing (costs stay NULL = unavailable). */
  pricing?: EffectivePricing | null
}

export interface RecomputeStaleResult {
  /** True when every session was recomputed (touched set unknown). */
  full: boolean
  sessionsRecomputed: number
  metricsUpdated: number
  rollupUpdated: number
  rollupRows: number
}

/**
 * Sessions that have api_messages but no usage_rollup rows or no session_metrics row; with `uncosted`,
 * also sessions that have a message with cost_status NULL.
 */
export const findIncompleteSessions = (db: Database.Database, uncosted = false): string[] =>
  incompleteSessionIds(db, uncosted)

export function recomputeStale(
  db: Database.Database,
  opts: RecomputeStaleOptions
): RecomputeStaleResult {
  const touched = opts.touchedSessionIds
  const full = touched === null
  let ids: string[] | undefined
  if (!full) ids = [...new Set([...findIncompleteSessions(db, !!opts.pricing), ...(touched ?? [])])]
  const out: RecomputeStaleResult = {
    full,
    sessionsRecomputed: 0,
    metricsUpdated: 0,
    rollupUpdated: 0,
    rollupRows: 0
  }
  if (ids && ids.length > 0) out.sessionsRecomputed = ids.length
  if (!ids || ids.length > 0) {
    const o = { sessionIds: ids, now: opts.now }
    if (opts.pricing) priceSessionMessages(db, ids ?? null, opts.pricing)
    const r = recomputeSessionMetrics(db, o)
    const u = recomputeUsageRollup(db, o)
    out.sessionsRecomputed = ids ? ids.length : r.sessionsUpdated
    out.metricsUpdated = r.sessionsUpdated
    out.rollupUpdated = u.sessionsUpdated
    out.rollupRows = u.rowsWritten
  }
  return out
}
