// Derived usage rollup: one row per (UTC hour, session, model) of token sums, computed from imported api_messages.
// Takes an open better-sqlite3 handle; no electron import, no clock (the caller passes `now`).
// Also stores cost: cost_micro_usd sums the derived cost of priced/fallback messages (NULL when none),
// unpriced_count counts messages with no price for their model and incomplete_count those missing a token count.
import type Database from 'better-sqlite3'
import { normalizeModelId } from '@shared/model-id'
import type { RecomputeOptions } from './session-metrics'

export interface UsageRollupResult {
  sessionsUpdated: number
  rowsWritten: number
}

interface MessageRow {
  occurred_at: string
  model: string | null
  input_tokens: number | null
  output_tokens: number | null
  cache_creation_tokens: number | null
  cache_read_tokens: number | null
  derived_cost_micro_usd: number | null
  cost_status: string | null
}

interface Bucket {
  hourStart: string
  modelKey: string
  rows: MessageRow[]
}

/** Sum of the non-null values; null when there are none (every contributor NULL). */
function sumNullable(values: (number | null)[]): number | null {
  let total: number | null = null
  for (const v of values) if (v !== null) total = (total ?? 0) + v
  return total
}

/** The UTC hour (ISO) a timestamp falls in, as the rollup buckets it; null when it does not parse. */
export function hourOf(iso: string): string | null {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  return new Date(t - (((t % 3_600_000) + 3_600_000) % 3_600_000)).toISOString()
}

export function recomputeUsageRollup(
  db: Database.Database,
  opts: RecomputeOptions
): UsageRollupResult {
  const ids =
    opts.sessionIds ??
    (db.prepare('SELECT session_id FROM sessions').all() as { session_id: string }[]).map(
      (r) => r.session_id
    )
  const exists = db.prepare('SELECT 1 FROM sessions WHERE session_id = ?')
  const readMessages = db.prepare(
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

  const result: UsageRollupResult = { sessionsUpdated: 0, rowsWritten: 0 }
  const run = db.transaction(() => {
    for (const id of ids) {
      if (!exists.get(id)) continue
      del.run(id)
      const buckets = new Map<string, Bucket>()
      for (const r of readMessages.all(id) as MessageRow[]) {
        const hour = hourOf(r.occurred_at)
        if (hour === null) continue
        const modelKey = r.model === null ? 'unknown' : normalizeModelId(r.model)
        const key = `${hour}\\u0000${modelKey}`
        let b = buckets.get(key)
        if (!b) buckets.set(key, (b = { hourStart: hour, modelKey, rows: [] }))
        b.rows.push(r)
      }
      for (const b of buckets.values()) {
        insert.run({
          hour: b.hourStart,
          id,
          model: b.modelKey,
          n: b.rows.length,
          tin: sumNullable(b.rows.map((r) => r.input_tokens)),
          tout: sumNullable(b.rows.map((r) => r.output_tokens)),
          cc: sumNullable(b.rows.map((r) => r.cache_creation_tokens)),
          cr: sumNullable(b.rows.map((r) => r.cache_read_tokens)),
          cost: sumNullable(
            b.rows.map((r) =>
              r.cost_status === 'priced' || r.cost_status === 'fallback'
                ? r.derived_cost_micro_usd
                : null
            )
          ),
          unpriced: b.rows.filter((r) => r.cost_status === 'unpriced').length,
          incomplete: b.rows.filter((r) => r.cost_status === 'incomplete').length,
          now: opts.now
        })
        result.rowsWritten++
      }
      result.sessionsUpdated++
    }
  })
  run()
  return result
}
