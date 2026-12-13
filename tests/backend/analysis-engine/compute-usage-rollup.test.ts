import { describe, expect, it } from 'vitest'
import { computeUsageRollup, type RollupMessage } from '../../../src/analysis-engine/usage-rollup'

const msg = (at: string, o: Partial<RollupMessage> = {}): RollupMessage => ({
  occurred_at: at,
  model: 'claude-sonnet-5-5',
  input_tokens: 10,
  output_tokens: 5,
  cache_creation_tokens: 0,
  cache_read_tokens: 0,
  derived_cost_micro_usd: null,
  cost_status: null,
  ...o
})

describe('computeUsageRollup', () => {
  it('buckets by UTC hour across an hour and a day boundary', () => {
    const b = computeUsageRollup([
      msg('2026-10-30T23:59:59.999Z'),
      msg('2026-10-31T00:00:00.000Z'),
      msg('2026-10-31T00:59:00.000Z')
    ])
    expect(b.map((x) => [x.hourStart, x.requestCount])).toEqual([
      ['2026-10-30T23:00:00.000Z', 1],
      ['2026-10-31T00:00:00.000Z', 2]
    ])
    expect(b[1]).toMatchObject({ tin: 20, tout: 10 })
  })

  it('keys a null model as unknown and normalises dated model ids', () => {
    const b = computeUsageRollup([
      msg('2026-10-31T01:00:00.000Z', { model: 'claude-sonnet-5-5-20261001' }),
      msg('2026-10-31T01:00:00.000Z', { model: null })
    ])
    expect(b.map((x) => x.modelKey)).toEqual(['claude-sonnet-5-5', 'unknown'])
  })

  it('skips a message whose time does not parse', () => {
    expect(computeUsageRollup([msg('not a time'), msg('2026-10-31T01:00:00.000Z')])).toHaveLength(1)
  })

  it('sums cost from priced and fallback rows only, and counts unpriced and incomplete', () => {
    const at = '2026-10-31T01:00:00.000Z'
    const [b] = computeUsageRollup([
      msg(at, { cost_status: 'priced', derived_cost_micro_usd: 100 }),
      msg(at, { cost_status: 'fallback', derived_cost_micro_usd: 30 }),
      msg(at, { cost_status: 'unpriced' }),
      msg(at, { cost_status: 'incomplete' }),
      msg(at)
    ])
    expect(b).toMatchObject({ requestCount: 5, cost: 130, unpriced: 1, incomplete: 1 })
  })

  it('keeps NULL tokens NULL, and sums the non-null ones', () => {
    const at = '2026-10-31T03:00:00.000Z'
    const nulls = {
      input_tokens: null,
      output_tokens: null,
      cache_creation_tokens: null,
      cache_read_tokens: null
    }
    expect(computeUsageRollup([msg(at, nulls)])[0]).toMatchObject({
      tin: null,
      tout: null,
      cc: null,
      cr: null,
      cost: null
    })
    expect(
      computeUsageRollup([msg(at, nulls), msg(at, { ...nulls, input_tokens: 7 })])[0]
    ).toMatchObject({
      tin: 7,
      requestCount: 2
    })
  })

  it('returns buckets in first-seen order', () => {
    const b = computeUsageRollup([
      msg('2026-10-31T05:00:00.000Z', { model: 'claude-haiku-5-5' }),
      msg('2026-10-31T04:00:00.000Z'),
      msg('2026-10-31T05:00:00.000Z')
    ])
    expect(b.map((x) => [x.hourStart, x.modelKey])).toEqual([
      ['2026-10-31T05:00:00.000Z', 'claude-haiku-5-5'],
      ['2026-10-31T04:00:00.000Z', 'claude-sonnet-5-5'],
      ['2026-10-31T05:00:00.000Z', 'claude-sonnet-5-5']
    ])
  })
})
