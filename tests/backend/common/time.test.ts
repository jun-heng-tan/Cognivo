import { describe, expect, it } from 'vitest'
import {
  addDays,
  dayDiff,
  formatYmd,
  localMidnight,
  localYmd,
  weekStart,
  ymdKey
} from '../../../src/main/common/time'

describe('time helpers', () => {
  it('finds the local calendar day of an instant in a zone', () => {
    const ms = Date.parse('2026-03-01T02:30:00.000Z')
    expect(localYmd(ms, 'UTC')).toEqual({ y: 2026, m: 3, d: 1 })
    expect(localYmd(ms, 'America/Los_Angeles')).toEqual({ y: 2026, m: 2, d: 28 })
  })
  it('finds local midnight, across a DST change', () => {
    expect(localMidnight({ y: 2026, m: 3, d: 8 }, 'America/Los_Angeles')).toBe(
      Date.parse('2026-03-08T08:00:00.000Z')
    )
    expect(localMidnight({ y: 2026, m: 3, d: 9 }, 'America/Los_Angeles')).toBe(
      Date.parse('2026-03-09T07:00:00.000Z')
    )
  })
  it('does calendar arithmetic independent of DST', () => {
    expect(addDays({ y: 2026, m: 2, d: 28 }, 1)).toEqual({ y: 2026, m: 3, d: 1 })
    expect(addDays({ y: 2026, m: 1, d: 1 }, -1)).toEqual({ y: 2025, m: 12, d: 31 })
    expect(dayDiff({ y: 2026, m: 3, d: 1 }, { y: 2026, m: 3, d: 8 })).toBe(7)
  })
  it('formats days zero padded and keys them unpadded', () => {
    expect(formatYmd({ y: 2026, m: 3, d: 4 })).toBe('2026-03-04')
    expect(ymdKey({ y: 2026, m: 3, d: 4 })).toBe('2026-3-4')
  })
  it('starts the week on a fixed day', () => {
    const start = weekStart({ y: 2026, m: 12, d: 13 })
    expect(dayDiff(start, { y: 2026, m: 12, d: 13 })).toBeLessThan(7)
    expect(dayDiff(start, { y: 2026, m: 12, d: 13 })).toBeGreaterThanOrEqual(0)
  })
})
