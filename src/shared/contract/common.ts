export type CertaintyLabel = 'measured' | 'estimated' | 'inferred'

/** Why a value is null. Null always means "not available", never zero. */
export type NullReason =
  'no_activity' | 'no_tool_calls' | 'unpriced' | 'incomplete' | 'pricing_unavailable' | 'no_usage'

/** One figure with its certainty. Null means "not available" (with a reason), never zero. */
export interface Figure<T> {
  value: T | null
  label: CertaintyLabel
  reason?: string
}
