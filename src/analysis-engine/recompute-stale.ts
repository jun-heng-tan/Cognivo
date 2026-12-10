// Decides which sessions have stale derived data and recomputes them: the sessions written by this run plus
// any that "have messages but no metrics or rollup rows".
import type Database from 'better-sqlite3'
import type { EffectivePricing } from '../shared/pricing'
import { priceSessionMessages } from './price-messages'
import { recomputeSessionMetrics } from './session-metrics'
import { recomputeUsageRollup } from './usage-rollup'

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
export function findIncompleteSessions(db: Database.Database, uncosted = false): string[] {
  return (
    db
      .prepare(
        `SELECT s.session_id AS id FROM sessions s
         WHERE EXISTS (SELECT 1 FROM api_messages m WHERE m.session_id = s.session_id)
           AND (NOT EXISTS (SELECT 1 FROM usage_rollup u WHERE u.session_id = s.session_id)
                OR NOT EXISTS (SELECT 1 FROM session_metrics x WHERE x.session_id = s.session_id)
                ${
                  uncosted
                    ? 'OR EXISTS (SELECT 1 FROM api_messages c WHERE c.session_id = s.session_id AND c.cost_status IS NULL)'
                    : ''
                })`
      )
      .all() as { id: string }[]
  ).map((r) => r.id)
}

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
