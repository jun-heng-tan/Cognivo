import { describe, expect, it } from 'vitest'
import { assignTurns } from '../../../src/analysis-engine/turn-assignment'

const turns = [
  { turnId: 'u1', promptedAt: '2026-12-01T10:00:00.000Z' },
  { turnId: 'u2', promptedAt: '2026-12-01T11:00:00.000Z' }
]
const resp = (id: string, at: string | null, agentId: string | null = null) => ({ id, agentId, at })
const call = (id: string, messageId: string, at: string | null, agentId: string | null = null) => ({
  id,
  messageId,
  agentId,
  at
})

describe('assignTurns', () => {
  it('puts an item before the first prompt in the start group', () => {
    const out = assignTurns(turns, [resp('m1', '2026-12-01T09:59:59.000Z')], [], [])
    expect(out.responseTurn.get('m1')).toBeNull()
  })

  it('gives an item at the same time as two prompts the later turn', () => {
    const same = [
      { turnId: 'a', promptedAt: '2026-12-01T10:00:00.000Z' },
      { turnId: 'b', promptedAt: '2026-12-01T10:00:00.000Z' }
    ]
    const out = assignTurns(same, [resp('m1', '2026-12-01T10:00:00.000Z')], [], [])
    expect(out.responseTurn.get('m1')).toBe('b')
  })

  it('takes the root Agent call turn for a nested subagent', () => {
    const out = assignTurns(
      turns,
      [
        resp('m1', '2026-12-01T10:30:00.000Z'),
        resp('s1', '2026-12-01T12:00:00.000Z', 'x'),
        resp('s2', '2026-12-01T12:05:00.000Z', 'y')
      ],
      [
        call('t1', 'm1', '2026-12-01T10:30:00.000Z'),
        call('t2', 's1', '2026-12-01T12:00:00.000Z', 'x'),
        call('t3', 's2', null, 'y')
      ],
      [
        { agentId: 'x', toolUseId: 't1' },
        { agentId: 'y', toolUseId: 't2' }
      ]
    )
    expect(out.responseTurn.get('s2')).toBe('u1')
    expect(out.callTurn.get('t2')).toBe('u1')
    expect(out.callTurn.get('t3')).toBe('u1')
  })

  it('falls back to the own time when the run chain is broken', () => {
    const out = assignTurns(
      turns,
      [resp('s1', '2026-12-01T11:30:00.000Z', 'x'), resp('s2', '2026-12-01T10:30:00.000Z', 'z')],
      [],
      [
        { agentId: 'x', toolUseId: null },
        { agentId: 'z', toolUseId: 'missing' }
      ]
    )
    expect(out.responseTurn.get('s1')).toBe('u2')
    expect(out.responseTurn.get('s2')).toBe('u1')
  })

  it('does not loop on a cyclic chain', () => {
    const out = assignTurns(
      turns,
      [resp('s1', '2026-12-01T11:30:00.000Z', 'x')],
      [call('t1', 's1', null, 'x')],
      [{ agentId: 'x', toolUseId: 't1' }]
    )
    expect(out.responseTurn.get('s1')).toBe('u2')
  })

  it('uses the response time for a call with no time', () => {
    const out = assignTurns(
      turns,
      [resp('m1', '2026-12-01T11:10:00.000Z')],
      [call('t1', 'm1', null)],
      []
    )
    expect(out.callTurn.get('t1')).toBe('u2')
  })
})
