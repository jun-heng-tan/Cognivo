// The date a retention period reaches back to. Pure: shared by the importer, retention and the worker.
const DAY_MS = 86_400_000

export interface Cutoff {
  ms: number
  iso: string
}

/** Cutoff for a retention period; null for Forever. */
export function cutoffFor(days: number | null, now: number | Date = Date.now()): Cutoff | null {
  if (days === null || !Number.isFinite(days) || days <= 0) return null
  const t = now instanceof Date ? now.getTime() : now
  const ms = t - days * DAY_MS
  return { ms, iso: new Date(ms).toISOString() }
}
