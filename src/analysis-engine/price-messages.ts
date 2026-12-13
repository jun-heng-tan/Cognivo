// Prices one stored api_messages row with the pure priceMessage function. Pure: no database.
// The job in main/domains/analysis loads uncosted rows and writes the result back. Cost stays NULL when unknown, never 0.
import { priceMessage, type EffectivePricing } from '@shared/pricing'

/** The api_messages columns that feed the price. */
export interface StoredPriceInput {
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

/** The price, status and priced model of a stored row. */
export function priceStoredMessage(
  row: StoredPriceInput,
  pricing: EffectivePricing
): ReturnType<typeof priceMessage> {
  return priceMessage(
    {
      model: row.model,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheCreation5mTokens: row.cache_creation_5m_tokens,
      cacheCreation1hTokens: row.cache_creation_1h_tokens,
      cacheCreationTokens: row.cache_creation_tokens,
      cacheReadTokens: row.cache_read_tokens,
      webSearchRequests: row.web_search_requests,
      speed: row.speed,
      inferenceGeo: row.inference_geo
    },
    pricing
  )
}
