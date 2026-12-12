import { describe, expect, it } from 'vitest'
import bundledJson from '../../../../resources/pricing.json'
import {
  canonicalPricingJson,
  effectivePricing,
  priceMessage,
  resolvePrice,
  sanitizeOverrides,
  validatePriceList,
  type PriceList,
  type PriceMessageInput
} from '../../../../src/shared/pricing'

const checked = validatePriceList(bundledJson)
if (!checked.ok) throw new Error(checked.error)
const bundled: PriceList = checked.list

const msg = (o: Partial<PriceMessageInput> = {}): PriceMessageInput => ({
  model: 'claude-opus-5-5',
  inputTokens: 0,
  outputTokens: 0,
  cacheCreation5mTokens: null,
  cacheCreation1hTokens: null,
  cacheCreationTokens: null,
  cacheReadTokens: null,
  webSearchRequests: null,
  speed: null,
  inferenceGeo: null,
  ...o
})

describe('resolvePrice', () => {
  it('matches an exact id after normalisation', () => {
    const r = resolvePrice('claude-opus-5-5-20260101', bundled)
    expect(r?.match).toBe('exact')
    expect(r?.price.id).toBe('claude-opus-5-5')
  })
  it('matches the longest id prefix', () => {
    const r = resolvePrice('claude-opus-4-8-something', bundled)
    expect(r?.match).toBe('prefix')
    expect(r?.price.id).toBe('claude-opus-4-8')
  })
  it('falls back to the family price and labels it', () => {
    const r = resolvePrice('claude-opus-9', bundled)
    expect(r?.match).toBe('fallback')
    expect(r?.price.id).toBe('claude-opus-5-5')
  })
  it('treats a numeric continuation as a new version and uses the family price', () => {
    for (const [id, family] of [
      ['claude-fable-5-2', 'claude-fable-5-1'],
      ['claude-opus-5-7', 'claude-opus-5-5'],
      ['claude-sonnet-5-6-20270101', 'claude-sonnet-5-5']
    ]) {
      const r = resolvePrice(id, bundled)
      expect({ id, match: r?.match, price: r?.price.id }).toEqual({
        id,
        match: 'fallback',
        price: family
      })
    }
  })
  it('keeps the prefix price for a non-numeric continuation', () => {
    const r = resolvePrice('claude-opus-5-5-latest', bundled)
    expect(r?.match).toBe('prefix')
    expect(r?.price.id).toBe('claude-opus-5-5')
  })
  it('only matches a prefix that ends at a hyphen', () => {
    const r = resolvePrice('claude-opus-55', bundled)
    expect(r?.match).toBe('fallback')
    expect(r?.price.id).toBe('claude-opus-5-5')
  })
  it('returns null for an unknown or empty model', () => {
    expect(resolvePrice('gpt-4', bundled)).toBeNull()
    expect(resolvePrice(null, bundled)).toBeNull()
    expect(resolvePrice('  ', bundled)).toBeNull()
  })
})

describe('priceMessage', () => {
  it('prices the 5m and 1h cache writes at their own rates', () => {
    const r = priceMessage(
      msg({
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 2000,
        cacheCreation5mTokens: 300,
        cacheCreation1hTokens: 100
      }),
      bundled
    )
    // 4000 + 10000 + 400 + 1500 + 800
    expect(r).toEqual({ microUsd: 16700, status: 'priced', pricedModel: 'claude-opus-5-5' })
  })
  it('uses the aggregate cache write at the 5m rate when the split is missing', () => {
    const r = priceMessage(msg({ cacheCreationTokens: 400 }), bundled)
    expect(r.microUsd).toBe(2000)
  })
  it('treats a NULL cache read as zero', () => {
    expect(priceMessage(msg({ inputTokens: 10 }), bundled).microUsd).toBe(40)
  })
  it('reports incomplete with NULL cost when input or output is NULL', () => {
    const r = priceMessage(msg({ outputTokens: null }), bundled)
    expect(r).toEqual({ microUsd: null, status: 'incomplete', pricedModel: 'claude-opus-5-5' })
    expect(priceMessage(msg({ model: 'gpt-4', inputTokens: null }), bundled).pricedModel).toBeNull()
  })
  it('reports unpriced with NULL cost for an unknown model, never 0', () => {
    expect(priceMessage(msg({ model: 'gpt-4', inputTokens: 5 }), bundled)).toEqual({
      microUsd: null,
      status: 'unpriced',
      pricedModel: null
    })
  })
  it('labels a family match as fallback', () => {
    const r = priceMessage(msg({ model: 'claude-opus-9', inputTokens: 1000 }), bundled)
    expect(r.status).toBe('fallback')
    expect(r.microUsd).toBe(4000)
  })
  it('applies the Haiku 5.5 long-context multipliers only above the threshold', () => {
    const base = { model: 'claude-haiku-5-5', outputTokens: 1000 }
    const at = priceMessage(msg({ ...base, inputTokens: 100000 }), bundled)
    const over = priceMessage(msg({ ...base, inputTokens: 100001 }), bundled)
    expect(at.microUsd).toBe(100000 * 0.1 + 1000 * 0.5) // 10,500
    expect(over.microUsd).toBe(Math.round(100001 * 0.1 * 5 + 1000 * 0.5 * 5)) // 52,501
  })
  it('counts cache read and writes toward the long-context threshold', () => {
    const r = priceMessage(
      msg({ model: 'claude-haiku-5-5', inputTokens: 1, cacheReadTokens: 100000 }),
      bundled
    )
    expect(r.microUsd).toBe(Math.round((0.1 + 100000 * 0.01) * 5))
  })
  it('multiplies token cost in fast mode only when the model supports it', () => {
    expect(priceMessage(msg({ inputTokens: 1000, speed: 'fast' }), bundled).microUsd).toBe(8000)
    const sonnet = msg({ model: 'claude-sonnet-5-5', inputTokens: 1000, speed: 'fast' })
    expect(priceMessage(sonnet, bundled).microUsd).toBe(2000)
  })
  it('applies the inference geo multiplier when present', () => {
    const list = { ...bundled, inferenceGeoMultiplier: { us: 1.1 } }
    expect(priceMessage(msg({ inputTokens: 1000, inferenceGeo: 'us' }), list).microUsd).toBe(4400)
    expect(priceMessage(msg({ inputTokens: 1000, inferenceGeo: 'eu' }), list).microUsd).toBe(4000)
  })
  it('adds the web search fee in micro-dollars, after the multipliers', () => {
    const r = priceMessage(msg({ inputTokens: 1000, webSearchRequests: 3, speed: 'fast' }), bundled)
    expect(r.microUsd).toBe(8000 + 30000)
  })
  it('rounds once to an integer', () => {
    const r = priceMessage(
      msg({ model: 'claude-haiku-5-5', inputTokens: 5, outputTokens: 1 }),
      bundled
    )
    expect(r.microUsd).toBe(1) // 0.5 + 0.5 = 1.0
    const r2 = priceMessage(msg({ model: 'claude-haiku-5-5', inputTokens: 1 }), bundled)
    expect(r2.microUsd).toBe(0) // 0.1
    expect(Number.isInteger(r2.microUsd)).toBe(true)
  })
})

describe('effectivePricing', () => {
  it('overrides only the given fields of a bundled model', () => {
    const e = effectivePricing(bundled, { 'claude-opus-5-5': { output: 21 } })
    const m = e.models.find((x) => x.id === 'claude-opus-5-5')!
    expect(m.output).toBe(21)
    expect(m.input).toBe(4)
    expect(m.fastMultiplier).toBe(2)
    expect(e.customIds).toEqual(['claude-opus-5-5'])
  })
  it('adds a full entry for a non-bundled model, matched exactly before the family', () => {
    const rates = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
    const e = effectivePricing(bundled, { 'claude-opus-7': rates })
    const m = e.models.find((x) => x.id === 'claude-opus-7')!
    expect(m).toMatchObject({ ...rates, label: 'claude-opus-7', family: 'opus' })
    expect(m.longContext).toBeUndefined()
    expect(resolvePrice('claude-opus-7', e)?.match).toBe('exact')
    expect(effectivePricing(bundled, { 'zzz-1': rates }).models.at(-1)?.family).toBe('unknown')
  })
  it('applies a custom price to dated, tagged and upper-case forms of its model', () => {
    const rates = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
    const { overrides } = sanitizeOverrides({ 'claude-newmodel-20261101': rates }, bundled)
    const e = effectivePricing(bundled, overrides)
    for (const model of [
      'claude-newmodel-20261101',
      'claude-newmodel-20261215',
      'claude-newmodel[1m]',
      'Claude-NewModel'
    ]) {
      const p = priceMessage(msg({ model, inputTokens: 1000, outputTokens: 1000 }), e)
      expect({ model, status: p.status, microUsd: p.microUsd }).toEqual({
        model,
        status: 'priced',
        microUsd: 3000
      })
    }
  })
  it('stays JSON-serialisable', () => {
    const e = effectivePricing(bundled, {})
    expect(JSON.parse(JSON.stringify(e))).toEqual(e)
  })
})

describe('sanitizeOverrides', () => {
  const full = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
  it('keeps valid partial overrides for bundled models', () => {
    const r = sanitizeOverrides({ 'claude-opus-5-5': { output: 20.5 } }, bundled)
    expect(r.overrides).toEqual({ 'claude-opus-5-5': { output: 20.5 } })
    expect(r.dropped).toEqual([])
  })
  it('drops negatives, NaN, strings, more than 4 decimals and unknown keys', () => {
    const r = sanitizeOverrides(
      {
        'claude-opus-5-5': {
          input: -1,
          output: NaN,
          cacheRead: '1',
          cacheWrite5m: 1.23456,
          cacheWrite1h: 1.2345,
          bogus: 1
        }
      },
      bundled
    )
    expect(r.overrides).toEqual({ 'claude-opus-5-5': { cacheWrite1h: 1.2345 } })
    expect(r.dropped).toHaveLength(5)
    expect(r.dropped.every((d) => d.modelId === 'claude-opus-5-5' && d.reason)).toBe(true)
  })
  it('requires all five rates for a model not in the bundle', () => {
    const r = sanitizeOverrides({ 'new-1': { input: 1 }, 'new-2': full }, bundled)
    expect(Object.keys(r.overrides)).toEqual(['new-2'])
    expect(r.dropped.some((d) => d.modelId === 'new-1')).toBe(true)
  })
  it('keys overrides by normalised id; the later of two colliding keys wins', () => {
    const r = sanitizeOverrides(
      {
        'Claude-Opus-5-5-20260101': { output: 1 },
        'claude-opus-5-5[1m]': { output: 2 },
        'new-3-20261101': full
      },
      bundled
    )
    expect(r.overrides).toEqual({ 'claude-opus-5-5': { output: 2 }, 'new-3': full })
    expect(r.dropped).toEqual([
      { modelId: 'claude-opus-5-5', reason: 'duplicate after normalising' }
    ])
  })
  it('ignores non-object input', () => {
    expect(sanitizeOverrides(null, bundled).overrides).toEqual({})
  })
})

describe('validatePriceList', () => {
  it('accepts the bundled file', () => {
    expect(validatePriceList(bundledJson).ok).toBe(true)
  })
  it('rejects a negative rate, a duplicate id and a dangling family', () => {
    const clone = (): PriceList => JSON.parse(JSON.stringify(bundled))
    const neg = clone()
    neg.models[0].input = -1
    expect(validatePriceList(neg).ok).toBe(false)
    const dup = clone()
    dup.models[1].id = dup.models[0].id
    expect(validatePriceList(dup).ok).toBe(false)
    const fam = clone()
    fam.families.opus = 'nope'
    expect(validatePriceList(fam).ok).toBe(false)
    expect(validatePriceList(null).ok).toBe(false)
  })
})

describe('canonicalPricingJson', () => {
  it('ignores key and model order, and changes when a rate changes', () => {
    const reordered: PriceList = {
      ...bundled,
      models: [...bundled.models]
        .reverse()
        .map((m) => Object.fromEntries(Object.entries(m).reverse()) as typeof m)
    }
    expect(canonicalPricingJson(reordered)).toBe(canonicalPricingJson(bundled))
    const changed = effectivePricing(bundled, { 'claude-opus-5-5': { input: 4.5 } })
    expect(canonicalPricingJson(changed)).not.toBe(canonicalPricingJson(bundled))
  })
  it('ignores asOf, source, labels and model family, so they never make costs stale', () => {
    const base = canonicalPricingJson(bundled)
    const relabelled: PriceList = {
      ...bundled,
      asOf: '2027-01-01',
      source: 'https://example.com/pricing',
      models: bundled.models.map((m) => ({ ...m, label: `${m.label} (new)`, family: 'other' }))
    }
    expect(canonicalPricingJson(relabelled)).toBe(base)
    expect(canonicalPricingJson(effectivePricing(bundled, {}))).toBe(base)
  })
  it('changes when any price-affecting field changes', () => {
    const base = canonicalPricingJson(bundled)
    const withModel = (id: string, patch: object): PriceList => ({
      ...bundled,
      models: bundled.models.map((m) => (m.id === id ? { ...m, ...patch } : m))
    })
    const variants: [string, PriceList][] = [
      ['rate', withModel('claude-opus-5-5', { cacheRead: 0.3 })],
      [
        'longContext',
        withModel('claude-haiku-5-5', {
          longContext: { thresholdInputTokens: 100000, inputMultiplier: 4, outputMultiplier: 5 }
        })
      ],
      ['fastMultiplier', withModel('claude-opus-5-5', { fastMultiplier: 3 })],
      ['families', { ...bundled, families: { ...bundled.families, opus: 'claude-opus-5' } }],
      ['tools', { ...bundled, tools: { webSearchPerRequest: 0.02 } }],
      ['geo', { ...bundled, inferenceGeoMultiplier: { us: 1.1 } }]
    ]
    for (const [name, list] of variants)
      expect({ name, same: canonicalPricingJson(list) === base }).toEqual({ name, same: false })
  })
})
