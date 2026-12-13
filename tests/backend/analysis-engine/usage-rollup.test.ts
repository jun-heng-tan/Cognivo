import { describe, expect, it } from 'vitest'
import { hourOf } from '../../../src/analysis-engine/usage-rollup'

describe('hourOf', () => {
  it('floors to the UTC hour, before 1970 too, and returns null for an unparseable time', () => {
    expect(hourOf('2026-10-31T10:59:59.999Z')).toBe('2026-10-31T10:00:00.000Z')
    expect(hourOf('2026-10-31T10:30:00+05:30')).toBe('2026-10-31T05:00:00.000Z')
    expect(hourOf('1969-12-31T23:30:00.000Z')).toBe('1969-12-31T23:00:00.000Z')
    expect(hourOf('not a time')).toBeNull()
  })
})
