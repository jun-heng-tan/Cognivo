import { describe, expect, it } from 'vitest'
import { loadBundledPriceList, pricingHash } from '../../../../src/main/domains/pricing'
import { effectivePricing } from '../../../../src/shared/pricing'

describe('loadBundledPriceList', () => {
  it('loads and validates the bundled list, returning the cached result', () => {
    const r = loadBundledPriceList()
    expect(r.ok).toBe(true)
    expect(loadBundledPriceList()).toBe(r)
  })
})

describe('pricingHash', () => {
  it('is a stable sha256 and changes when one rate changes', () => {
    const r = loadBundledPriceList()
    if (!r.ok) throw new Error(r.error)
    const h = pricingHash(r.list)
    expect(h).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(pricingHash(effectivePricing(r.list, {}))).toBe(h)
    expect(pricingHash(effectivePricing(r.list, { 'claude-opus-5-5': { output: 21 } }))).not.toBe(h)
  })
})
