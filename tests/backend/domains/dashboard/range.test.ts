import { describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { previousPeriod, resolveBounds } from '../../../../src/main/domains/dashboard/range'
import type { DashboardSelection } from '../../../../src/shared/ipc-contract'

const LA = 'America/Los_Angeles'
const NOW = Date.parse('2026-10-31T20:00:00.000Z') // 13:00 PDT
// Only All history reads the database (first rollup hour).
const db = {
  prepare: () => ({ get: () => ({ first: '2026-01-01T00:00:00.000Z' }) })
} as unknown as Database.Database
const prev = (s: DashboardSelection) => previousPeriod(s, resolveBounds(db, s, NOW, LA))

describe('previousPeriod', () => {
  it('today: the same length that ends at local midnight', () => {
    expect(prev({ range: 'today' })).toEqual({
      lo: '2026-10-30T17:59:59.999Z',
      hi: '2026-10-31T06:59:59.999Z'
    })
  })

  it('7d and 30d: the same length before the first day', () => {
    // 7d starts Oct 25 07:00Z and runs 6 d 13 h (+1 ms) to now.
    expect(prev({ range: '7d' })).toEqual({
      lo: '2026-10-18T17:59:59.999Z',
      hi: '2026-10-25T06:59:59.999Z'
    })
    // 30d starts Oct 2 07:00Z and runs 29 d 13 h (+1 ms).
    expect(prev({ range: '30d' })).toEqual({
      lo: '2026-09-02T17:59:59.999Z',
      hi: '2026-10-02T06:59:59.999Z'
    })
  })

  it('custom past span: exactly the previous whole days', () => {
    expect(prev({ range: 'custom', from: '2026-10-20', to: '2026-10-22' })).toEqual({
      lo: '2026-10-17T07:00:00.000Z',
      hi: '2026-10-20T06:59:59.999Z'
    })
  })

  it('custom across the DST change keeps the length in milliseconds (49 h)', () => {
    const now = Date.parse('2026-11-10T20:00:00.000Z')
    const s: DashboardSelection = { range: 'custom', from: '2026-11-01', to: '2026-11-02' }
    expect(previousPeriod(s, resolveBounds(db, s, now, LA))).toEqual({
      lo: '2026-10-30T06:00:00.000Z',
      hi: '2026-11-01T06:59:59.999Z'
    })
  })

  it('All history has none', () => {
    expect(prev({ range: 'all' })).toBeNull()
  })
})
