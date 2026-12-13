// Derived session metrics: per-session token totals, cost, turn and errored-tool-call counts computed from a
// session's messages, tool-call counts and turn count. Cached so the Sessions list can sort and page without aggregating.
// Pure: no database, no clock. The job in main/domains/analysis loads the inputs and stores the result.
// Cost follows the usage_rollup rule: the sum of priced and fallback message costs, NULL when none is priced.
export interface MessageRow {
  agent_id: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  cache_creation_tokens: number | null
  cost_status: string | null
  derived_cost_micro_usd: number | null
}

export type CostReason = 'no_usage' | 'unpriced' | 'incomplete' | 'pricing_unavailable'

/** SUM, or null when the list is empty or any value is null ("not available" stays NULL). */
export function sumOrNull(values: (number | null)[]): number | null {
  if (values.length === 0) return null
  let total = 0
  for (const v of values) {
    if (v === null) return null
    total += v
  }
  return total
}

const costed = (r: MessageRow): boolean =>
  r.cost_status === 'priced' || r.cost_status === 'fallback'

/** Sum of priced and fallback costs; null when none is priced. */
export function costOf(rows: MessageRow[]): number | null {
  let total: number | null = null
  for (const r of rows) {
    if (costed(r) && r.derived_cost_micro_usd !== null)
      total = (total ?? 0) + r.derived_cost_micro_usd
  }
  return total
}

/** Why a session's cost is null; undefined when it has a value. */
export function sessionCostReason(rows: MessageRow[], cost: number | null): CostReason | undefined {
  if (cost !== null) return undefined
  if (rows.length === 0) return 'no_usage'
  if (rows.some((r) => r.cost_status === 'unpriced')) return 'unpriced'
  if (rows.some((r) => r.cost_status === 'incomplete')) return 'incomplete'
  return 'pricing_unavailable'
}

export interface ToolCounts {
  /** Tool calls, how many have a recorded outcome, and how many of those errored. */
  n: number
  known: number
  errs: number
}

export interface SessionMetricsInput {
  messages: MessageRow[]
  tools: ToolCounts
  turnCount: number
}

export interface SessionMetrics {
  tin: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
  cost: number | null
  subCost: number | null
  costReason: CostReason | null
  uncosted: number
  turns: number
  errs: number | null
  errsReason: 'no_error_data' | null
}

/** One session's cached figures from its messages, tool-call counts and turn count. */
export function computeSessionMetrics({
  messages: rows,
  tools,
  turnCount
}: SessionMetricsInput): SessionMetrics {
  const cost = costOf(rows)
  // No tool calls is a real zero; tool calls whose outcome was never recorded are not.
  const errorsUnknown = tools.n > 0 && tools.known === 0
  return {
    tin: sumOrNull(rows.map((r) => r.input_tokens)),
    tout: sumOrNull(rows.map((r) => r.output_tokens)),
    tcr: sumOrNull(rows.map((r) => r.cache_read_tokens)),
    tcc: sumOrNull(rows.map((r) => r.cache_creation_tokens)),
    cost,
    subCost: costOf(rows.filter((r) => r.agent_id !== null)),
    costReason: sessionCostReason(rows, cost) ?? null,
    uncosted:
      cost === null
        ? 0
        : rows.filter((r) => r.cost_status === 'unpriced' || r.cost_status === 'incomplete').length,
    turns: turnCount,
    errs: errorsUnknown ? null : tools.errs,
    errsReason: errorsUnknown ? 'no_error_data' : null
  }
}
