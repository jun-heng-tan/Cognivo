// Derived session metrics: per-session token totals, cost, turn and errored-tool-call counts computed from imported
// api_messages, tool_events and turns. Cached here so the Sessions list can sort and page without aggregating.
// Takes an open better-sqlite3 handle; no electron import, no clock (the caller passes `now`).
// Cost follows the usage_rollup rule: the sum of priced and fallback message costs, NULL when none is priced.
import type Database from 'better-sqlite3'

export interface RecomputeOptions {
  /** Only these sessions; omitted means every session. */
  sessionIds?: readonly string[]
  /** ISO-8601 UTC timestamp written to computed_at. */
  now: string
}

export interface RecomputeResult {
  sessionsUpdated: number
}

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

const NOT_COMPUTED = 'not_computed_yet'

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

export function recomputeSessionMetrics(
  db: Database.Database,
  opts: RecomputeOptions
): RecomputeResult {
  const ids =
    opts.sessionIds ??
    (db.prepare('SELECT session_id FROM sessions').all() as { session_id: string }[]).map(
      (r) => r.session_id
    )
  const readMessages = db.prepare(
    `SELECT agent_id, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
            cost_status, derived_cost_micro_usd
     FROM api_messages WHERE session_id = ? ORDER BY message_id`
  )
  const readTools = db.prepare(
    `SELECT COUNT(*) AS n, COUNT(is_error) AS known, COALESCE(SUM(is_error), 0) AS errs
     FROM tool_events WHERE session_id = ?`
  )
  const readTurns = db.prepare('SELECT COUNT(*) AS n FROM turns WHERE session_id = ?')
  const exists = db.prepare('SELECT 1 FROM sessions WHERE session_id = ?')
  // The other signal columns are only set on first insert; a later signals pass owns them afterwards.
  const upsert = db.prepare(
    `INSERT INTO session_metrics (
       session_id, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_creation_tokens,
       cost_micro_usd, cost_subagent_micro_usd, cost_reason, uncosted_message_count, turn_count,
       error_count, error_count_reason, human_reject_count_reason, interruption_count_reason,
       rework_count_reason, health_reason, computed_at)
     VALUES (@id, @tin, @tout, @tcr, @tcc, @cost, @subCost, @costReason, @uncosted, @turns,
       @errs, @errsReason, @nc, @nc, @nc, @nc, @now)
     ON CONFLICT(session_id) DO UPDATE SET
       total_input_tokens = excluded.total_input_tokens,
       total_output_tokens = excluded.total_output_tokens,
       total_cache_read_tokens = excluded.total_cache_read_tokens,
       total_cache_creation_tokens = excluded.total_cache_creation_tokens,
       cost_micro_usd = excluded.cost_micro_usd,
       cost_subagent_micro_usd = excluded.cost_subagent_micro_usd,
       cost_reason = excluded.cost_reason,
       uncosted_message_count = excluded.uncosted_message_count,
       turn_count = excluded.turn_count,
       error_count = excluded.error_count,
       error_count_reason = excluded.error_count_reason,
       computed_at = excluded.computed_at`
  )

  const result: RecomputeResult = { sessionsUpdated: 0 }
  const run = db.transaction(() => {
    for (const id of ids) {
      if (!exists.get(id)) continue
      const rows = readMessages.all(id) as MessageRow[]
      const tools = readTools.get(id) as { n: number; known: number; errs: number }
      const turns = readTurns.get(id) as { n: number }
      const cost = costOf(rows)
      // No tool calls is a real zero; tool calls whose outcome was never recorded are not.
      const errorsUnknown = tools.n > 0 && tools.known === 0
      upsert.run({
        id,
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
            : rows.filter((r) => r.cost_status === 'unpriced' || r.cost_status === 'incomplete')
                .length,
        turns: turns.n,
        errs: errorsUnknown ? null : tools.errs,
        errsReason: errorsUnknown ? 'no_error_data' : null,
        nc: NOT_COMPUTED,
        now: opts.now
      })
      result.sessionsUpdated++
    }
  })
  run()
  return result
}
