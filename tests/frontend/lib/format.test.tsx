import { describe, expect, it } from 'vitest'
import { formatChange, formatRating } from '@renderer/lib/format'

describe('formatChange', () => {
  it('shows an arrow and a whole percent', () => {
    expect(formatChange(0.23)).toBe('▲ 23%')
    expect(formatChange(-0.124)).toBe('▼ 12%')
    expect(formatChange(15)).toBe('▲ 1,500%')
  })
  it('shows no arrow for no change and "<1%" for a tiny one', () => {
    expect(formatChange(0)).toBe('0%')
    expect(formatChange(0.001)).toBe('▲ <1%')
    expect(formatChange(-0.004)).toBe('▼ <1%')
  })
})

describe('formatRating', () => {
  it('uses one decimal', () => {
    expect(formatRating(4.25)).toBe('4.3')
    expect(formatRating(3)).toBe('3.0')
  })
})
