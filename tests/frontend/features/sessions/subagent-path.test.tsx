import { describe, expect, it } from 'vitest'
import { subagentPath } from '@renderer/features/sessions/detail/turns/subagent-path'
import { subagentEntry, toolEntry } from '../../helpers/test-api'

describe('subagentPath', () => {
  const inner = toolEntry({ callKey: 'deep' })
  const mid = subagentEntry({ callKey: 'mid', entries: [inner] })
  const outer = subagentEntry({ callKey: 'outer', entries: [toolEntry({ callKey: 'x' }), mid] })
  const entries = [toolEntry({ callKey: 'top' }), outer]

  it('is empty for a main-thread call', () => {
    expect(subagentPath(entries, 'top')).toEqual([])
  })
  it('lists the enclosing runs, outermost first', () => {
    expect(subagentPath(entries, 'x')).toEqual(['outer'])
    expect(subagentPath(entries, 'deep')).toEqual(['outer', 'mid'])
  })
  it('includes the run itself when the call is an Agent call', () => {
    expect(subagentPath(entries, 'outer')).toEqual(['outer'])
    expect(subagentPath(entries, 'mid')).toEqual(['outer', 'mid'])
  })
  it('is empty for an unknown call, or a run without entries', () => {
    expect(subagentPath(entries, 'zzz')).toEqual([])
    expect(subagentPath([subagentEntry({ entries: null })], 'zzz')).toEqual([])
  })
})
