import type Database from 'better-sqlite3'

/** The api_messages columns that feed the price. */
export interface UncostedMessageRow {
  message_id: string
  model: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_creation_5m_tokens: number | null
  cache_creation_1h_tokens: number | null
  cache_creation_tokens: number | null
  cache_read_tokens: number | null
  web_search_requests: number | null
  speed: string | null
  inference_geo: string | null
}

export interface MessageCost {
  pricedModel: string | null
  status: string
  cost: number | null
}

/** Ids of the sessions with at least one message not priced yet. */
export const uncostedSessionIds = (db: Database.Database): string[] =>
  (
    db.prepare('SELECT DISTINCT session_id FROM api_messages WHERE cost_status IS NULL').all() as {
      session_id: string
    }[]
  ).map((r) => r.session_id)

/** Ids of the sessions with at least one message. */
export const sessionIdsWithMessages = (db: Database.Database): string[] =>
  (
    db.prepare('SELECT DISTINCT session_id FROM api_messages').all() as { session_id: string }[]
  ).map((r) => r.session_id)

/** Clears the stored cost of every message of a session, so it is priced again. */
export const clearSessionCosts = (db: Database.Database, sessionId: string): void => {
  db.prepare(
    'UPDATE api_messages SET priced_model = NULL, cost_status = NULL, derived_cost_micro_usd = NULL WHERE session_id = ?'
  ).run(sessionId)
}

/** Prepares the pricing statements once; the returned methods reuse them for each session and message. */
export function createMessagePricingWriter(db: Database.Database) {
  const read = db.prepare<[string], UncostedMessageRow>(
    `SELECT message_id, model, input_tokens, output_tokens, cache_creation_5m_tokens,
       cache_creation_1h_tokens, cache_creation_tokens, cache_read_tokens, web_search_requests,
       speed, inference_geo
     FROM api_messages WHERE session_id = ? AND cost_status IS NULL`
  )
  const write = db.prepare(
    `UPDATE api_messages SET priced_model = @pricedModel, cost_status = @status,
       derived_cost_micro_usd = @cost WHERE message_id = @id`
  )
  return {
    /** The session's messages with cost_status NULL. */
    uncosted: (sessionId: string): UncostedMessageRow[] => read.all(sessionId),
    writeCost: (messageId: string, price: MessageCost): void => {
      write.run({
        id: messageId,
        pricedModel: price.pricedModel,
        status: price.status,
        cost: price.cost
      })
    }
  }
}
