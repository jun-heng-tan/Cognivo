import { describe, expect, it } from 'vitest'
import {
  priceStoredMessage,
  type StoredPriceInput
} from '../../../src/analysis-engine/price-messages'
import type { EffectivePricing } from '../../../src/shared/pricing'

const row = (o: Partial<StoredPriceInput> = {}): StoredPriceInput => ({
  message_id: 'm1',
  model: 'claude-unknown-model',
  input_tokens: 100,
  output_tokens: 50,
  cache_creation_5m_tokens: 0,
  cache_creation_1h_tokens: 0,
  cache_creation_tokens: 0,
  cache_read_tokens: 0,
  web_search_requests: 0,
  speed: null,
  inference_geo: null,
  ...o
})
const PRICING: EffectivePricing = {
  schemaVersion: 1,
  source: 'test',
  asOf: '2026-01-01',
  models: [
    {
      id: 'claude-test-1',
      label: 'Test',
      family: 'test',
      input: 2,
      output: 10,
      cacheWrite5m: 3,
      cacheWrite1h: 4,
      cacheRead: 1
    }
  ],
  families: {},
  tools: { webSearchPerRequest: 0 },
  inferenceGeoMultiplier: {},
  customIds: []
}

describe('priceStoredMessage', () => {
  it('maps the stored columns onto the price', () => {
    const r = row({
      model: 'claude-test-1',
      cache_creation_5m_tokens: 10,
      cache_creation_1h_tokens: 20,
      cache_creation_tokens: 30,
      cache_read_tokens: 40
    })
    // 100*2 + 10*3 + 20*4 + 40*1 + 50*10
    expect(priceStoredMessage(r, PRICING)).toEqual({
      microUsd: 850,
      status: 'priced',
      pricedModel: 'claude-test-1'
    })
  })

  it('leaves an unknown model unpriced', () => {
    expect(priceStoredMessage(row(), PRICING)).toEqual({
      microUsd: null,
      status: 'unpriced',
      pricedModel: null
    })
  })

  it('is incomplete when a token count is missing', () => {
    expect(priceStoredMessage(row({ input_tokens: null }), PRICING).status).toBe('incomplete')
  })
})
