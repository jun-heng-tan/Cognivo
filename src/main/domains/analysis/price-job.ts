// Prices stored api_messages with the pure priceStoredMessage function and writes the result back
// (priced_model, cost_status, derived_cost_micro_usd). Only rows with cost_status NULL are priced.
// Takes an open better-sqlite3 handle; no electron import. Cost stays NULL when unknown, never 0.
import type Database from 'better-sqlite3'
import { priceStoredMessage } from '@engine/price-messages'
import type { EffectivePricing } from '@shared/pricing'
import {
  createMessagePricingWriter,
  uncostedSessionIds
} from '@main/store/repositories/message-pricing'
import { inTransaction } from '@main/store/transaction'

/** Prices messages with cost_status NULL in the given sessions (null = all). Returns the count priced. */
export function priceSessionMessages(
  db: Database.Database,
  sessionIds: readonly string[] | null,
  pricing: EffectivePricing
): number {
  const ids = sessionIds ?? uncostedSessionIds(db)
  const messages = createMessagePricingWriter(db)
  let count = 0
  inTransaction(db, () => {
    for (const sid of ids) {
      for (const r of messages.uncosted(sid)) {
        const p = priceStoredMessage(r, pricing)
        messages.writeCost(r.message_id, {
          pricedModel: p.pricedModel,
          status: p.status,
          cost: p.microUsd
        })
        count++
      }
    }
  })
  return count
}
