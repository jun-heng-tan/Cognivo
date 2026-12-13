// Derived usage rollup: one row per (UTC hour, session, model) of token sums, built from imported api_messages.
// Loads each session's messages, buckets them with the pure engine and replaces the session's rollup rows.
// Takes an open better-sqlite3 handle; no electron import, no clock (the caller passes `now`).
import type Database from 'better-sqlite3'
import { computeUsageRollup } from '@engine/usage-rollup'
import { createUsageRollupWriter } from '@main/store/repositories/rollups'
import { allSessionIds, existingSessionIds } from '@main/store/repositories/sessions'
import { inTransaction } from '@main/store/transaction'
import type { RecomputeOptions } from './session-metrics-job'

export interface UsageRollupResult {
  sessionsUpdated: number
  rowsWritten: number
}

export function recomputeUsageRollup(
  db: Database.Database,
  opts: RecomputeOptions
): UsageRollupResult {
  const ids = opts.sessionIds ?? allSessionIds(db)
  const rollup = createUsageRollupWriter(db)
  const result: UsageRollupResult = { sessionsUpdated: 0, rowsWritten: 0 }
  inTransaction(db, () => {
    const stored = existingSessionIds(db, ids)
    for (const id of ids) {
      if (!stored.has(id)) continue
      rollup.deleteSession(id)
      for (const bucket of computeUsageRollup(rollup.messages(id))) {
        rollup.insert(id, bucket, opts.now)
        result.rowsWritten++
      }
      result.sessionsUpdated++
    }
  })
  return result
}
