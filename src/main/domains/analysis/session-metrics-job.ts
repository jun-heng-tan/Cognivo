// Derived session metrics: loads each session's messages, tool-call counts and turn count, computes the figures with the
// pure engine and caches them in session_metrics so the Sessions list can sort and page without aggregating.
// Takes an open better-sqlite3 handle; no electron import, no clock (the caller passes `now`).
// Cost follows the usage_rollup rule: the sum of priced and fallback message costs, NULL when none is priced.
import type Database from 'better-sqlite3'
import { computeSessionMetrics } from '@engine/session-metrics'
import { allSessionIds, existingSessionIds } from '@main/store/repositories/sessions'
import { createSessionMetricsWriter } from '@main/store/repositories/session-metrics'
import { inTransaction } from '@main/store/transaction'

export interface RecomputeOptions {
  /** Only these sessions; omitted means every session. */
  sessionIds?: readonly string[]
  /** ISO-8601 UTC timestamp written to computed_at. */
  now: string
}

export interface RecomputeResult {
  sessionsUpdated: number
}

export function recomputeSessionMetrics(
  db: Database.Database,
  opts: RecomputeOptions
): RecomputeResult {
  const ids = opts.sessionIds ?? allSessionIds(db)
  const store = createSessionMetricsWriter(db)
  const result: RecomputeResult = { sessionsUpdated: 0 }
  inTransaction(db, () => {
    const stored = existingSessionIds(db, ids)
    for (const id of ids) {
      if (!stored.has(id)) continue
      const metrics = computeSessionMetrics({
        messages: store.messages(id),
        tools: store.toolCounts(id),
        turnCount: store.turnCount(id)
      })
      store.upsert(id, metrics, opts.now)
      result.sessionsUpdated++
    }
  })
  return result
}
