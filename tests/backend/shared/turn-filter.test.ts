import { describe, expect, it } from 'vitest'
import type { EntryKind, TurnFigureRow } from '../../../src/shared/ipc-contract'
import { NO_TURN_FILTERS, isTurnFiltered, matchesTurn } from '../../../src/shared/turn-filter'
import type { TurnFacts } from '../../../src/shared/turn-filter'

const figures = (extra: Partial<TurnFigureRow> = {}): TurnFigureRow => ({
  turnId: 't1',
  number: 1,
  promptedAt: null,
  durationMs: { value: 1, label: 'measured' },
  tokens: { value: 1, label: 'measured' },
  cost: { value: 1, label: 'estimated' },
  toolCalls: 0,
  tools: [],
  erroredCalls: 0,
  erroredTools: [],
  erroredCost: { value: null, label: 'estimated' },
  skills: [],
  hasCompaction: false,
  subagentRuns: [],
  ...extra
})
const turn = (kinds: EntryKind[] | null, f: Partial<TurnFigureRow> | null = {}): TurnFacts => ({
  turnId: 't1',
  kinds,
  figures: f === null ? null : figures(f)
})
const on = (patch: Partial<typeof NO_TURN_FILTERS>) => ({ ...NO_TURN_FILTERS, ...patch })

describe('matchesTurn', () => {
  it('keeps every turn when no filter is on', () => {
    expect(isTurnFiltered(NO_TURN_FILTERS)).toBe(false)
    expect(matchesTurn(NO_TURN_FILTERS, turn(['prompt']))).toBe(true)
    expect(matchesTurn(NO_TURN_FILTERS, turn(null, null))).toBe(true)
  })

  it('Prompts needs a prompt entry; without the file any turn but the start group is a prompt', () => {
    expect(matchesTurn(on({ prompts: true }), turn(['prompt']))).toBe(true)
    expect(matchesTurn(on({ prompts: true }), turn(['slash']))).toBe(false)
    expect(matchesTurn(on({ prompts: true }), turn(null))).toBe(true)
    expect(matchesTurn(on({ prompts: true }), { ...turn(null), turnId: null })).toBe(false)
  })

  it('Slash commands needs a slash entry and never matches without the file', () => {
    expect(matchesTurn(on({ slash: true }), turn(['slash']))).toBe(true)
    expect(matchesTurn(on({ slash: true }), turn(['prompt']))).toBe(false)
    expect(matchesTurn(on({ slash: true }), turn(null))).toBe(false)
  })

  it('Tool calls matches stored calls or a tool_call entry', () => {
    const f = on({ toolCalls: true })
    expect(matchesTurn(f, turn(null, { toolCalls: 2 }))).toBe(true)
    expect(matchesTurn(f, turn(['tool_call'], { toolCalls: 0 }))).toBe(true)
    expect(matchesTurn(f, turn(['tool_call'], null))).toBe(true)
    expect(matchesTurn(f, turn(['prompt'], { toolCalls: 0 }))).toBe(false)
    expect(matchesTurn(f, turn(null, null))).toBe(false)
  })

  it('named tools match any of them, and take over from Tool calls', () => {
    const t = turn(null, { toolCalls: 1, tools: [{ name: 'Bash', calls: 1 }] })
    expect(matchesTurn(on({ tools: ['Edit', 'Bash'] }), t)).toBe(true)
    expect(matchesTurn(on({ tools: ['Edit'] }), t)).toBe(false)
    expect(matchesTurn(on({ toolCalls: true, tools: ['Edit'] }), t)).toBe(false)
    expect(matchesTurn(on({ tools: ['Bash'] }), turn(['tool_call'], null))).toBe(false)
  })

  it('Errors, Subagents and Compaction read the stored figures', () => {
    expect(matchesTurn(on({ errors: true }), turn(null, { erroredTools: ['Bash'] }))).toBe(true)
    expect(matchesTurn(on({ errors: true }), turn(null, {}))).toBe(false)
    const run = { agentId: 'a', agentType: null }
    expect(matchesTurn(on({ subagents: true }), turn(null, { subagentRuns: [run] }))).toBe(true)
    expect(matchesTurn(on({ subagents: true }), turn(null, {}))).toBe(false)
    expect(matchesTurn(on({ compaction: true }), turn(null, { hasCompaction: true }))).toBe(true)
    expect(matchesTurn(on({ compaction: true }), turn(['compaction'], null))).toBe(true)
    expect(matchesTurn(on({ compaction: true }), turn(['prompt'], {}))).toBe(false)
  })

  it('a turn written after the last sync (no figures) fails every figure-only filter', () => {
    for (const f of [on({ errors: true }), on({ subagents: true }), on({ tools: ['Bash'] })])
      expect(matchesTurn(f, turn(['prompt'], null))).toBe(false)
  })

  it('combines filters with AND', () => {
    const f = on({ prompts: true, errors: true })
    expect(matchesTurn(f, turn(['prompt'], { erroredTools: ['Bash'] }))).toBe(true)
    expect(matchesTurn(f, turn(['slash'], { erroredTools: ['Bash'] }))).toBe(false)
    expect(matchesTurn(f, turn(['prompt'], {}))).toBe(false)
    expect(isTurnFiltered(f)).toBe(true)
  })
})
