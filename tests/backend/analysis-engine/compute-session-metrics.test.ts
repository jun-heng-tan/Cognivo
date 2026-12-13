import { describe, expect, it } from 'vitest'
import {
  computeSessionMetrics,
  type MessageRow,
  type ToolCounts
} from '../../../src/analysis-engine/session-metrics'

const msg = (o: Partial<MessageRow> = {}): MessageRow => ({
  agent_id: null,
  input_tokens: 10,
  output_tokens: 5,
  cache_read_tokens: 0,
  cache_creation_tokens: 0,
  cost_status: null,
  derived_cost_micro_usd: null,
  ...o
})
const NO_TOOLS: ToolCounts = { n: 0, known: 0, errs: 0 }
const compute = (messages: MessageRow[], tools = NO_TOOLS, turnCount = 0) =>
  computeSessionMetrics({ messages, tools, turnCount })

describe('computeSessionMetrics', () => {
  it('totals tokens over every message and passes the turn count through', () => {
    const m = compute([msg(), msg({ input_tokens: 1, cache_read_tokens: 20 })], NO_TOOLS, 3)
    expect(m).toMatchObject({ tin: 11, tout: 10, tcr: 20, tcc: 0, turns: 3 })
  })

  it('keeps a total NULL when any message lacks the value', () => {
    const m = compute([msg(), msg({ input_tokens: null })])
    expect(m).toMatchObject({ tin: null, tout: 10 })
  })

  it('sums priced and fallback costs and splits out the subagent share', () => {
    const m = compute([
      msg({ cost_status: 'priced', derived_cost_micro_usd: 1_000 }),
      msg({ agent_id: 'a', cost_status: 'fallback', derived_cost_micro_usd: 250 })
    ])
    expect(m).toMatchObject({ cost: 1_250, subCost: 250, costReason: null, uncosted: 0 })
  })

  it('counts unpriced and incomplete messages left out of a partial cost', () => {
    const m = compute([
      msg({ cost_status: 'priced', derived_cost_micro_usd: 1_000 }),
      msg({ cost_status: 'unpriced' }),
      msg({ cost_status: 'incomplete' })
    ])
    expect(m).toMatchObject({ cost: 1_000, subCost: null, uncosted: 2 })
  })

  it('gives the reason when nothing is priced', () => {
    expect(compute([msg()])).toMatchObject({
      cost: null,
      costReason: 'pricing_unavailable',
      uncosted: 0
    })
    expect(
      compute([msg({ cost_status: 'incomplete' }), msg({ cost_status: 'unpriced' })])
    ).toMatchObject({
      costReason: 'unpriced'
    })
    expect(compute([msg({ cost_status: 'incomplete' })])).toMatchObject({
      costReason: 'incomplete'
    })
  })

  it('is NULL with no_usage for a session without messages', () => {
    expect(compute([])).toMatchObject({
      tin: null,
      cost: null,
      costReason: 'no_usage',
      turns: 0,
      errs: 0,
      errsReason: null
    })
  })

  it('treats no tool calls as zero errors, but unrecorded outcomes as not available', () => {
    expect(compute([], { n: 0, known: 0, errs: 0 })).toMatchObject({ errs: 0, errsReason: null })
    expect(compute([], { n: 4, known: 0, errs: 0 })).toMatchObject({
      errs: null,
      errsReason: 'no_error_data'
    })
    expect(compute([], { n: 4, known: 3, errs: 2 })).toMatchObject({ errs: 2, errsReason: null })
  })
})
