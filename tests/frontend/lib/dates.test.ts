import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  dayCount,
  describeRange,
  formatRange,
  isYmd,
  quickRanges,
  todayYmd
} from '@renderer/lib/dates'

describe('dates', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
  })

  it('counts whole days inclusively, unaffected by DST', () => {
    expect(dayCount('2026-10-20', '2026-10-20')).toBe(1)
    expect(dayCount('2026-10-31', '2026-11-02')).toBe(3)
    expect(dayCount('2026-03-07', '2026-03-09')).toBe(3)
    expect(dayCount('2026-07-04', '2026-10-31')).toBe(120)
  })

  it('moves by months to the first of the month', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-01')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01')
  })

  it('accepts only real calendar days', () => {
    expect(isYmd('2026-10-20')).toBe(true)
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-01', '', null, 20261020]) {
      expect(isYmd(bad)).toBe(false)
    }
  })

  it('formats a span, dropping the repeated year', () => {
    expect(formatRange({ from: '2026-10-03', to: '2026-10-18' })).toBe('Oct 3 – Oct 18, 2026')
    expect(formatRange({ from: '2025-12-30', to: '2026-01-02' })).toBe('Dec 30, 2025 – Jan 2, 2026')
    expect(formatRange({ from: '2026-10-03', to: '2026-10-03' })).toBe('Oct 3, 2026')
    expect(describeRange({ from: '2026-10-03', to: '2026-10-03' })).toBe('Oct 3, 2026 · 1 day')
    expect(describeRange({ from: '2026-10-03', to: '2026-10-18' })).toBe(
      'Oct 3 – Oct 18, 2026 · 16 days'
    )
  })

  it('quick ranges: last month crosses the year in January', () => {
    const q = Object.fromEntries(quickRanges('2027-01-10').map((r) => [r.label, r.range]))
    expect(q['This month']).toEqual({ from: '2027-01-01', to: '2027-01-10' })
    expect(q['Last month']).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(q['Last 90 days']).toEqual({ from: '2026-10-13', to: '2027-01-10' })
    expect(q['This year']).toEqual({ from: '2027-01-01', to: '2027-01-10' })
  })

  it('today is the local calendar day', () => {
    expect(todayYmd(new Date(2026, 9, 31, 23, 59).getTime())).toBe('2026-10-31')
  })
})
