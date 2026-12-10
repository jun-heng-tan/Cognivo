// Shared by the session summary, the Calls page and the per-turn figures: the rows of one session as read from the
// database, and the helpers that turn them into labelled figures. NULL means "not available" with a reason, never 0.
import { costOf, sessionCostReason, sumOrNull } from '../../analysis-engine/session-metrics'
import type { MessageRow } from '../../analysis-engine/session-metrics'
import type { Figure } from '../../shared/ipc-contract'

export interface Response extends MessageRow {
  message_id: string
  model: string | null
  skill: string | null
  effort: string | null
  thinking_tokens: number | null
  occurred_at: string | null
}

export interface Tool {
  tool_use_id: string
  message_id: string
  agent_id: string | null
  tool_name: string
  is_error: number | null
  human_rejected: number | null
  permission_decision: string | null
  file_path_hash: string | null
  skill_name: string | null
  occurred_at: string | null
  interrupted: number | null
}

export interface Run {
  agent_id: string
  agent_type: string | null
  tool_use_id: string | null
}

/** In prompted_at order; `number` is 1-based. */
export interface TurnInfo {
  turn_id: string
  prompted_at: string
  duration_ms: number | null
  number: number
}

/** Everything one session's detail needs, read once. Turn ids by response (message id) and call (tool use id). */
export interface SessionFacts {
  responses: Response[]
  tools: Tool[]
  runs: Run[]
  turns: TurnInfo[]
  responseTurn: Map<string, string | null>
  callTurn: Map<string, string | null>
}

/** mcp__<server>__<tool>. */
export const mcpServerOf = (toolName: string): string | null =>
  /^mcp__(.+?)__./.exec(toolName)?.[1] ?? null

export const measured = (value: number | null, reason: string): Figure<number> =>
  value === null ? { value, label: 'measured', reason } : { value, label: 'measured' }

export function costFigure(rows: Response[]): Figure<number> {
  const value = costOf(rows)
  const reason = sessionCostReason(rows, value)
  return { value, label: 'estimated', ...(reason ? { reason } : {}) }
}

export const tokensFigure = (rows: Response[]): Figure<number> =>
  measured(
    sumOrNull(
      rows.flatMap((r) => [
        r.input_tokens,
        r.output_tokens,
        r.cache_read_tokens,
        r.cache_creation_tokens
      ])
    ),
    rows.length === 0 ? 'no_responses' : 'incomplete'
  )

/** Errored calls; null when there are calls but no outcome was ever recorded. */
export const erroredFigure = (calls: Tool[]): Figure<number> =>
  measured(
    calls.length > 0 && calls.every((c) => c.is_error === null)
      ? null
      : calls.filter((c) => c.is_error === 1).length,
    'no_error_data'
  )

export function group<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const r of rows) {
    const k = key(r)
    const list = out.get(k)
    if (list) list.push(r)
    else out.set(k, [r])
  }
  return out
}

/** Highest first, unavailable last. */
export const byCost = (a: { cost: Figure<number> }, b: { cost: Figure<number> }): number =>
  (b.cost.value ?? -1) - (a.cost.value ?? -1)

export const distinct = <T>(values: (T | null)[]): T[] => [
  ...new Set(values.filter((v): v is T => v !== null))
]

/** An errored call as the Calls view shows it: a rejected call is "rejected", not errored. */
export const isErrored = (t: Tool): boolean => t.is_error === 1 && t.human_rejected !== 1

/** Responses with no priced cost. */
export const unpricedCount = (rows: Response[]): number =>
  rows.filter((r) => costOf([r]) === null).length

/** The distinct responses that made the given calls, in response order. */
export function responsesOf(responses: Response[], calls: Tool[]): Response[] {
  const ids = new Set(calls.map((c) => c.message_id))
  return responses.filter((r) => ids.has(r.message_id))
}
