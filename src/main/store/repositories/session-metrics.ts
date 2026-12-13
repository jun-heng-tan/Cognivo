import type Database from 'better-sqlite3'

export interface MetricsMessageRow {
  agent_id: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  cache_creation_tokens: number | null
  cost_status: string | null
  derived_cost_micro_usd: number | null
}

export interface ToolCountsRow {
  n: number
  known: number
  errs: number
}

export interface SessionMetricsValues {
  tin: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
  cost: number | null
  subCost: number | null
  costReason: string | null
  uncosted: number
  turns: number
  errs: number | null
  errsReason: string | null
}

const NOT_COMPUTED = 'not_computed_yet'

/** Prepares the session-metrics statements once; the returned methods reuse them for each session. */
export function createSessionMetricsWriter(db: Database.Database) {
  const readMessages = db.prepare<[string], MetricsMessageRow>(
    `SELECT agent_id, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
            cost_status, derived_cost_micro_usd
     FROM api_messages WHERE session_id = ? ORDER BY message_id`
  )
  const readTools = db.prepare<[string], ToolCountsRow>(
    `SELECT COUNT(*) AS n, COUNT(is_error) AS known, COALESCE(SUM(is_error), 0) AS errs
     FROM tool_events WHERE session_id = ?`
  )
  const readTurns = db.prepare<[string], { n: number }>(
    'SELECT COUNT(*) AS n FROM turns WHERE session_id = ?'
  )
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
  return {
    messages: (sessionId: string): MetricsMessageRow[] => readMessages.all(sessionId),
    toolCounts: (sessionId: string): ToolCountsRow => readTools.get(sessionId) as ToolCountsRow,
    turnCount: (sessionId: string): number => (readTurns.get(sessionId) as { n: number }).n,
    upsert: (sessionId: string, m: SessionMetricsValues, now: string): void => {
      upsert.run({ id: sessionId, ...m, nc: NOT_COMPUTED, now })
    }
  }
}
