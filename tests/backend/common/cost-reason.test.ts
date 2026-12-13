import { describe, expect, it } from 'vitest'
import { costReason, iso } from '../../../src/main/common/cost-reason'

const row = (
  r: Partial<{ n: number; cost: number | null; unpriced: number; incomplete: number }>
) => ({
  n: 1,
  cost: null,
  unpriced: 0,
  incomplete: 0,
  ...r
})

describe('costReason', () => {
  it('is undefined when the cost has a value, even a zero', () => {
    expect(costReason(row({ cost: 0 }))).toBeUndefined()
    expect(costReason(row({ cost: 1234 }))).toBeUndefined()
  })
  it('explains a null cost in a fixed order', () => {
    expect(costReason(row({ n: 0 }))).toBe('no_usage')
    expect(costReason(row({ unpriced: 2, incomplete: 3 }))).toBe('unpriced')
    expect(costReason(row({ incomplete: 3 }))).toBe('incomplete')
    expect(costReason(row({}))).toBe('pricing_unavailable')
  })
})

describe('iso', () => {
  it('formats epoch milliseconds as an ISO string', () => {
    expect(iso(0)).toBe('1970-01-01T00:00:00.000Z')
  })
})
