import type Database from 'better-sqlite3'

/** True when any API message is stored. */
export const hasMessages = (db: Database.Database): boolean =>
  db.prepare('SELECT 1 FROM api_messages LIMIT 1').get() !== undefined

export interface UnpricedModelRow {
  model: string | null
  status: 'unpriced' | 'fallback'
  pricedModel: string | null
  n: number
}

/** API messages not priced exactly (unpriced or fallback), counted per model and priced-as model. */
export const unpricedModelRows = (db: Database.Database): UnpricedModelRow[] =>
  db
    .prepare(
      `SELECT model, cost_status AS status, priced_model AS pricedModel, COUNT(*) AS n
       FROM api_messages WHERE cost_status IN ('unpriced','fallback')
       GROUP BY model, cost_status, priced_model`
    )
    .all() as UnpricedModelRow[]

export interface SessionResponseRow {
  message_id: string
  agent_id: string | null
  model: string | null
  skill: string | null
  effort: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  cache_creation_tokens: number | null
  thinking_tokens: number | null
  cost_status: string | null
  derived_cost_micro_usd: number | null
  occurred_at: string | null
}

/** The API messages of one session, in time order. */
export const sessionResponses = (db: Database.Database, sessionId: string): SessionResponseRow[] =>
  db
    .prepare(
      `SELECT message_id, agent_id, model, skill, effort, input_tokens, output_tokens, cache_read_tokens,
              cache_creation_tokens, thinking_tokens, cost_status, derived_cost_micro_usd, occurred_at
       FROM api_messages WHERE session_id = ? ORDER BY occurred_at, message_id`
    )
    .all(sessionId) as SessionResponseRow[]

/** How many API messages of the session came from a subagent. */
export const subagentMessageCount = (db: Database.Database, sessionId: string): number =>
  (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM api_messages WHERE session_id = ? AND agent_id IS NOT NULL'
      )
      .get(sessionId) as { n: number }
  ).n

/** Skills of the given sessions: attributed ones, most used first. */
export const pageSkills = (
  db: Database.Database,
  sessionIds: string[]
): { session_id: string; skill: string }[] =>
  db
    .prepare(
      `SELECT session_id, skill FROM api_messages
         WHERE session_id IN (${sessionIds.map(() => '?').join(', ')}) AND skill IS NOT NULL
         GROUP BY session_id, skill ORDER BY session_id, COUNT(*) DESC, skill`
    )
    .all(...sessionIds) as { session_id: string; skill: string }[]
