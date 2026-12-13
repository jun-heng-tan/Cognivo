import { describe, expect, it } from 'vitest'
import { cutoffFor } from '../../../src/main/common/retention-cutoff'

describe('cutoffFor', () => {
  it('is null for Forever and now minus days otherwise', () => {
    expect(cutoffFor(null, 0)).toBeNull()
    const now = Date.parse('2026-11-15T00:00:00.000Z')
    const c = cutoffFor(30, now)!
    expect(c.ms).toBe(now - 30 * 86400000)
    expect(c.iso).toBe('2026-10-16T00:00:00.000Z')
  })
  it('is null for zero, negative and non-finite periods', () => {
    expect(cutoffFor(0, 0)).toBeNull()
    expect(cutoffFor(-5, 0)).toBeNull()
    expect(cutoffFor(Number.NaN, 0)).toBeNull()
    expect(cutoffFor(Number.POSITIVE_INFINITY, 0)).toBeNull()
  })
  it('accepts a Date as the clock', () => {
    const now = new Date('2026-11-15T00:00:00.000Z')
    expect(cutoffFor(1, now)?.iso).toBe('2026-11-14T00:00:00.000Z')
  })
})
