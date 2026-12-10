// Prices stored api_messages with the pure priceMessage function and writes the result back
// (priced_model, cost_status, derived_cost_micro_usd). Only rows with cost_status NULL are priced.
// Takes an open better-sqlite3 handle; no electron import. Cost stays NULL when unknown, never 0.
import type Database from 'better-sqlite3'
import { priceMessage, type EffectivePricing } from '../shared/pricing'

interface Row {
  message_id: string
  model: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_creation_5m_tokens: number | null
  cache_creation_1h_tokens: number | null
  cache_creation_tokens: number | null
  cache_read_tokens: number | null
  web_search_requests: number | null
  speed: string | null
  inference_geo: string | null
}

/** Prices messages with cost_status NULL in the given sessions (null = all). Returns the count priced. */
export function priceSessionMessages(
  db: Database.Database,
  sessionIds: readonly string[] | null,
  pricing: EffectivePricing
): number {
  const ids =
    sessionIds ??
    (
      db
        .prepare('SELECT DISTINCT session_id FROM api_messages WHERE cost_status IS NULL')
        .all() as { session_id: string }[]
    ).map((r) => r.session_id)
  const read = db.prepare(
    `SELECT message_id, model, input_tokens, output_tokens, cache_creation_5m_tokens,
       cache_creation_1h_tokens, cache_creation_tokens, cache_read_tokens, web_search_requests,
       speed, inference_geo
     FROM api_messages WHERE session_id = ? AND cost_status IS NULL`
  )
  const write = db.prepare(
    `UPDATE api_messages SET priced_model = @pricedModel, cost_status = @status,
       derived_cost_micro_usd = @cost WHERE message_id = @id`
  )
  let count = 0
  const run = db.transaction(() => {
    for (const sid of ids) {
      for (const r of read.all(sid) as Row[]) {
        const p = priceMessage(
          {
            model: r.model,
            inputTokens: r.input_tokens,
            outputTokens: r.output_tokens,
            cacheCreation5mTokens: r.cache_creation_5m_tokens,
            cacheCreation1hTokens: r.cache_creation_1h_tokens,
            cacheCreationTokens: r.cache_creation_tokens,
            cacheReadTokens: r.cache_read_tokens,
            webSearchRequests: r.web_search_requests,
            speed: r.speed,
            inferenceGeo: r.inference_geo
          },
          pricing
        )
        write.run({
          id: r.message_id,
          pricedModel: p.pricedModel,
          status: p.status,
          cost: p.microUsd
        })
        count++
      }
    }
  })
  run()
  return count
}
