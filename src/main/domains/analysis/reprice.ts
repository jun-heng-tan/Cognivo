// Re-prices every stored message at the given prices, one transaction per session (so a session's costs
// are all old or all new, never mixed) and rebuilds that session's rollup rows and metrics in the same transaction.
// Reads stored tokens only; never re-reads transcript files. No electron import.
import type Database from 'better-sqlite3'
import type { EffectivePricing } from '@shared/pricing'
import { clearSessionCosts, sessionIdsWithMessages } from '@main/store/repositories/message-pricing'
import { transactional } from '@main/store/transaction'
import { priceSessionMessages } from './price-job'
import { recomputeSessionMetrics } from './session-metrics-job'
import { recomputeUsageRollup } from './usage-rollup-job'

export interface RepriceOptions {
  onProgress?: (done: number, total: number) => void
  /** Checked between sessions. */
  shouldCancel?: () => boolean
  now?: string
}

export interface RepriceResult {
  sessions: number
  cancelled: boolean
}

export function repriceAll(
  db: Database.Database,
  pricing: EffectivePricing,
  opts: RepriceOptions = {}
): RepriceResult {
  const ids = sessionIdsWithMessages(db)
  const one = transactional(db, (id: string, now: string) => {
    clearSessionCosts(db, id)
    priceSessionMessages(db, [id], pricing)
    recomputeUsageRollup(db, { sessionIds: [id], now })
    // The cached session cost must follow the new prices too.
    recomputeSessionMetrics(db, { sessionIds: [id], now })
  })
  let done = 0
  opts.onProgress?.(0, ids.length)
  for (const id of ids) {
    if (opts.shouldCancel?.()) return { sessions: done, cancelled: true }
    one(id, opts.now ?? new Date().toISOString())
    done++
    opts.onProgress?.(done, ids.length)
  }
  return { sessions: done, cancelled: false }
}
