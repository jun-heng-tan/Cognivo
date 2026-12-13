// Pure helpers shared by the dashboard, projects and sessions: ISO timestamps and why a summed cost is null.
import type { NullReason } from '@shared/ipc-contract'

export const iso = (ms: number): string => new Date(ms).toISOString()

/**
 * Why a summed cost is null: no rollup rows, an unpriced model, missing token counts, or rows not
 * priced at all (the price list did not load). Undefined when the cost has a value.
 */
export function costReason(r: {
  n: number
  cost: number | null
  unpriced: number
  incomplete: number
}): NullReason | undefined {
  if (r.cost !== null) return undefined
  if (r.n === 0) return 'no_usage'
  if (r.unpriced > 0) return 'unpriced'
  if (r.incomplete > 0) return 'incomplete'
  return 'pricing_unavailable'
}
