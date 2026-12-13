import type Database from 'better-sqlite3'

export interface SessionModelRollupRow {
  model_key: string
  n: number
  tin: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
  cost: number | null
  unpriced: number
  incomplete: number
}

/** One session's usage per model, highest cost first and unpriced last. */
export const sessionModelRollup = (
  db: Database.Database,
  sessionId: string
): SessionModelRollupRow[] =>
  db
    .prepare(
      `SELECT model_key, COUNT(*) AS n, SUM(input_tokens) AS tin, SUM(output_tokens) AS tout,
              SUM(cache_read_tokens) AS tcr, SUM(cache_creation_tokens) AS tcc,
              SUM(cost_micro_usd) AS cost, SUM(unpriced_count) AS unpriced,
              SUM(incomplete_count) AS incomplete
       FROM usage_rollup WHERE session_id = ? GROUP BY model_key
       ORDER BY cost IS NULL, cost DESC, model_key`
    )
    .all(sessionId) as SessionModelRollupRow[]

/** Every model key with usage, except "unknown", alphabetical. */
export const knownModelKeys = (db: Database.Database): string[] =>
  (
    db
      .prepare(
        "SELECT DISTINCT model_key FROM usage_rollup WHERE model_key <> 'unknown' ORDER BY model_key"
      )
      .all() as { model_key: string }[]
  ).map((r) => r.model_key)

export interface RollupTotalsRow {
  n: number
  sessions: number
  cost: number | null
  costSessions: number
  unpriced: number
  incomplete: number
}

export interface RollupModelRow {
  model: string
  n: number
  reqs: number
  sessions: number
  ti: number | null
  to: number | null
  tr: number | null
  tc: number | null
  cost: number | null
  unpriced: number
  incomplete: number
}

export interface RollupTokenMixRow {
  i: number | null
  o: number | null
  cc: number | null
  cr: number | null
}

/** The earliest rollup hour (ISO), or null when nothing is rolled up. */
export const firstRollupHour = (db: Database.Database): string | null =>
  (
    db.prepare('SELECT MIN(hour_start) AS first FROM usage_rollup').get() as {
      first: string | null
    }
  ).first

/** Priced cost per rollup hour in [lo, hi]. */
export const costPerHour = (
  db: Database.Database,
  p: { lo: string; hi: string }
): { h: string; cost: number }[] =>
  db
    .prepare(
      `SELECT hour_start AS h, SUM(cost_micro_usd) AS cost FROM usage_rollup
       WHERE hour_start >= @lo AND hour_start <= @hi AND cost_micro_usd IS NOT NULL GROUP BY hour_start`
    )
    .all(p) as { h: string; cost: number }[]

/** Rollup totals (rows, sessions, cost, unpriced/incomplete) in [lo, hi]. */
export const rollupTotals = (
  db: Database.Database,
  p: { lo: string; hi: string }
): RollupTotalsRow =>
  db
    .prepare(
      `SELECT COUNT(*) AS n, COUNT(DISTINCT session_id) AS sessions,
              SUM(cost_micro_usd) AS cost,
              COUNT(DISTINCT CASE WHEN cost_micro_usd IS NOT NULL THEN session_id END) AS costSessions,
              COALESCE(SUM(unpriced_count), 0) AS unpriced, COALESCE(SUM(incomplete_count), 0) AS incomplete
       FROM usage_rollup WHERE hour_start >= @lo AND hour_start <= @hi`
    )
    .get(p) as RollupTotalsRow

/** Usage, requests and cost per model in [lo, hi]. */
export const usageByModel = (
  db: Database.Database,
  p: { lo: string; hi: string }
): RollupModelRow[] =>
  db
    .prepare(
      `SELECT model_key AS model, COUNT(*) AS n, SUM(request_count) AS reqs,
                COUNT(DISTINCT session_id) AS sessions,
                SUM(input_tokens) AS ti, SUM(output_tokens) AS [to],
                SUM(cache_read_tokens) AS tr, SUM(cache_creation_tokens) AS tc, SUM(cost_micro_usd) AS cost,
                SUM(unpriced_count) AS unpriced, SUM(incomplete_count) AS incomplete
         FROM usage_rollup WHERE hour_start >= @lo AND hour_start <= @hi GROUP BY model_key`
    )
    .all(p) as RollupModelRow[]

/** Token totals by kind in [lo, hi]. */
export const tokenTotals = (
  db: Database.Database,
  p: { lo: string; hi: string }
): RollupTokenMixRow =>
  db
    .prepare(
      `SELECT SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cache_creation_tokens) AS cc,
              SUM(cache_read_tokens) AS cr
       FROM usage_rollup WHERE hour_start >= @lo AND hour_start <= @hi`
    )
    .get(p) as RollupTokenMixRow

export interface RollupSourceRow {
  occurred_at: string
  model: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_creation_tokens: number | null
  cache_read_tokens: number | null
  derived_cost_micro_usd: number | null
  cost_status: string | null
}

export interface RollupBucketValues {
  hourStart: string
  modelKey: string
  requestCount: number
  tin: number | null
  tout: number | null
  cc: number | null
  cr: number | null
  cost: number | null
  unpriced: number
  incomplete: number
}

/** Prepares the usage-rollup statements once; the returned methods reuse them for each session. */
export function createUsageRollupWriter(db: Database.Database) {
  const readMessages = db.prepare<[string], RollupSourceRow>(
    `SELECT occurred_at, model, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens,
       derived_cost_micro_usd, cost_status
     FROM api_messages WHERE session_id = ? ORDER BY occurred_at, message_id`
  )
  const del = db.prepare('DELETE FROM usage_rollup WHERE session_id = ?')
  const insert = db.prepare(
    `INSERT INTO usage_rollup (
       hour_start, session_id, model_key, request_count, input_tokens, output_tokens,
       cache_creation_tokens, cache_read_tokens, cost_micro_usd, unpriced_count, incomplete_count, computed_at)
     VALUES (@hour, @id, @model, @n, @tin, @tout, @cc, @cr, @cost, @unpriced, @incomplete, @now)`
  )
  return {
    messages: (sessionId: string): RollupSourceRow[] => readMessages.all(sessionId),
    deleteSession: (sessionId: string): void => {
      del.run(sessionId)
    },
    insert: (sessionId: string, b: RollupBucketValues, now: string): void => {
      insert.run({
        hour: b.hourStart,
        id: sessionId,
        model: b.modelKey,
        n: b.requestCount,
        tin: b.tin,
        tout: b.tout,
        cc: b.cc,
        cr: b.cr,
        cost: b.cost,
        unpriced: b.unpriced,
        incomplete: b.incomplete,
        now
      })
    }
  }
}
