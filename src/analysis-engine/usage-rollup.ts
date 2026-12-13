// Derived usage rollup: one row per (UTC hour, session, model) of token sums, computed from imported api_messages.
// Pure: no database, no clock. The job in main/domains/analysis loads the messages and stores the buckets.
// Also stores cost: cost_micro_usd sums the derived cost of priced/fallback messages (NULL when none),
// unpriced_count counts messages with no price for their model and incomplete_count those missing a token count.
import { normalizeModelId } from '@shared/model-id'

export interface RollupMessage {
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
  rows: RollupMessage[]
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

export interface RollupBucket {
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

/** Groups one session's messages (in occurred_at order) into (UTC hour, model) buckets, in first-seen order. */
export function computeUsageRollup(messages: RollupMessage[]): RollupBucket[] {
  const buckets = new Map<string, Bucket>()
  for (const r of messages) {
    const hour = hourOf(r.occurred_at)
    if (hour === null) continue
    const modelKey = r.model === null ? 'unknown' : normalizeModelId(r.model)
    const key = `${hour}\\u0000${modelKey}`
    let b = buckets.get(key)
    if (!b) buckets.set(key, (b = { hourStart: hour, modelKey, rows: [] }))
    b.rows.push(r)
  }
  return [...buckets.values()].map((b) => ({
    hourStart: b.hourStart,
    modelKey: b.modelKey,
    requestCount: b.rows.length,
    tin: sumNullable(b.rows.map((r) => r.input_tokens)),
    tout: sumNullable(b.rows.map((r) => r.output_tokens)),
    cc: sumNullable(b.rows.map((r) => r.cache_creation_tokens)),
    cr: sumNullable(b.rows.map((r) => r.cache_read_tokens)),
    cost: sumNullable(
      b.rows.map((r) =>
        r.cost_status === 'priced' || r.cost_status === 'fallback' ? r.derived_cost_micro_usd : null
      )
    ),
    unpriced: b.rows.filter((r) => r.cost_status === 'unpriced').length,
    incomplete: b.rows.filter((r) => r.cost_status === 'incomplete').length
  }))
}
