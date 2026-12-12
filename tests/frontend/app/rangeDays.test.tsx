import { describe, expect, it } from 'vitest'
import type { DashboardRangeInfo } from '@shared/ipc-contract'
import { rangeDays } from '@renderer/app/ranges'
import { ymdInZone } from '@renderer/lib/dates'

// .test.tsx so the frontend project runs it (OI1).

const info = (extra: Partial<DashboardRangeInfo>): DashboardRangeInfo => ({
  id: '30d',
  fromIso: '2026-10-02T00:00:00.000Z',
  toIso: '2026-10-31T15:00:00.000Z',
  granularity: 'day',
  timeZone: 'UTC',
  ...extra
})

describe('ymdInZone', () => {
  it('gives the day in the named zone, not the renderer’s', () => {
    expect(ymdInZone('2026-10-02T03:00:00.000Z', 'UTC')).toBe('2026-10-02')
    expect(ymdInZone('2026-10-02T03:00:00.000Z', 'America/Los_Angeles')).toBe('2026-10-01')
    expect(ymdInZone('2026-10-01T20:00:00.000Z', 'Asia/Kolkata')).toBe('2026-10-02')
  })
})

describe('rangeDays', () => {
  it('turns a preset into its first and last local day', () => {
    expect(rangeDays(info({}))).toEqual({ from: '2026-10-02', to: '2026-10-31' })
  })
  it('keeps a custom range on its last day (end is the last millisecond)', () => {
    expect(
      rangeDays(
        info({
          id: 'custom',
          fromIso: '2026-10-05T07:00:00.000Z',
          toIso: '2026-10-08T06:59:59.999Z',
          timeZone: 'America/Los_Angeles'
        })
      )
    ).toEqual({ from: '2026-10-05', to: '2026-10-07' })
  })
  it('has no days for All history', () => {
    expect(rangeDays(info({ id: 'all' }))).toEqual({ from: null, to: null })
    expect(rangeDays(info({ id: 'all', fromIso: null }))).toEqual({ from: null, to: null })
  })
})
