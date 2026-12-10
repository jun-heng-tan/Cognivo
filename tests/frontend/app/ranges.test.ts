import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_RANGE, loadRange, saveRange } from '@renderer/app/ranges'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('saved period', () => {
  it('round trips a preset and a custom span', () => {
    saveRange({ range: '7d' })
    expect(loadRange()).toEqual({ range: '7d' })
    saveRange({ range: 'custom', from: '2026-10-01', to: '2026-10-15' })
    expect(localStorage.getItem('cognivo.range')).toBe('custom')
    expect(loadRange()).toEqual({ range: 'custom', from: '2026-10-01', to: '2026-10-15' })
  })

  it('still reads a preset saved by an older version', () => {
    localStorage.setItem('cognivo.range', 'all')
    expect(loadRange()).toEqual({ range: 'all' })
  })

  it('falls back to the default on anything malformed', () => {
    const cases: (string | null)[] = [
      null,
      '{',
      JSON.stringify({ from: '2026-02-30', to: '2026-03-01' }),
      JSON.stringify({ from: '2026-10-15', to: '2026-10-01' }),
      JSON.stringify({ from: 1, to: 2 }),
      'null'
    ]
    for (const c of cases) {
      localStorage.clear()
      localStorage.setItem('cognivo.range', 'custom')
      if (c !== null) localStorage.setItem('cognivo.range.custom', c)
      expect(loadRange()).toEqual({ range: DEFAULT_RANGE })
    }
    localStorage.setItem('cognivo.range', 'bogus')
    expect(loadRange()).toEqual({ range: DEFAULT_RANGE })
  })

  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadRange()).toEqual({ range: DEFAULT_RANGE })
    expect(() => saveRange({ range: 'custom', from: '2026-10-01', to: '2026-10-02' })).not.toThrow()
  })
})
