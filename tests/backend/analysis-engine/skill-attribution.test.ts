import { describe, expect, it } from 'vitest'
import { attributeSkills, matchCalledSkills } from '../../../src/analysis-engine/skill-attribution'

const r = (messageId: string, agentId: string | null = null, skill: string | null = null) => ({
  messageId,
  agentId,
  skill
})
const run = (agentId: string, toolUseId: string | null) => ({ agentId, toolUseId })

describe('attributeSkills', () => {
  it('keeps the main thread attribution', () => {
    const out = attributeSkills([r('m1', null, 'a'), r('m2')], [], new Map())
    expect([...out]).toEqual([
      ['m1', 'a'],
      ['m2', null]
    ])
  })

  it('gives a whole run the skill that started it, over its own attribution', () => {
    const out = attributeSkills(
      [r('m1', null, 'a'), r('s1', 'x'), r('s2', 'x', 'b')],
      [run('x', 't1')],
      new Map([['t1', 'm1']])
    )
    expect([out.get('s1'), out.get('s2')]).toEqual(['a', 'a'])
  })

  it('follows nested runs up to the first skill', () => {
    const out = attributeSkills(
      [r('m1', null, 'a'), r('s1', 'x'), r('n1', 'y')],
      [run('x', 't1'), run('y', 't2')],
      new Map([
        ['t1', 'm1'],
        ['t2', 's1']
      ])
    )
    expect(out.get('n1')).toBe('a')
  })

  it('falls back to its own attribution only when the chain has no skill', () => {
    const out = attributeSkills(
      [r('m1'), r('s1', 'x', 'b'), r('s2', 'x')],
      [run('x', 't1')],
      new Map([['t1', 'm1']])
    )
    expect([out.get('s1'), out.get('s2')]).toEqual(['b', null])
  })

  it('survives a missing run, link or parent, and a cycle', () => {
    const out = attributeSkills(
      [r('s1', 'x'), r('s2', 'y', 'b'), r('s3', 'z'), r('c1', 'p'), r('c2', 'q')],
      [run('y', null), run('z', 'gone'), run('p', 't2'), run('q', 't1')],
      new Map([
        ['t1', 'c1'],
        ['t2', 'c2']
      ])
    )
    expect([...out.values()]).toEqual([null, 'b', null, null, null])
  })
})

describe('matchCalledSkills', () => {
  it('joins a plugin name to its attributed short name', () => {
    expect(matchCalledSkills(['p:x'], new Set(['x'])).get('p:x')).toBe('x')
  })
  it('keeps an exact or unmatched name', () => {
    expect(matchCalledSkills(['p:x'], new Set(['p:x', 'x'])).get('p:x')).toBe('p:x')
    expect(matchCalledSkills(['p:x'], new Set(['y'])).get('p:x')).toBe('p:x')
  })
  it('does not guess when two plugins share the short name', () => {
    const m = matchCalledSkills(['p:x', 'q:x'], new Set(['x']))
    expect([...m.values()]).toEqual(['p:x', 'q:x'])
  })
})
