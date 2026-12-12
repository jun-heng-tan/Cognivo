import type { Series } from '../ui/SeriesSwatch'

/** The name of the fourth, shared series. */
export const OTHER_MODELS = 'Other models'

/**
 * Series colour per model: the three costliest priced models get their own colour (1 to 3), the rest
 * share the fourth. The same rule everywhere, so a model keeps its colour across charts and tables.
 */
export function modelSeries(
  models: readonly { model: string; microUsd: number | null }[]
): Map<string, Series> {
  const ranked = [...models]
    .filter((m) => m.microUsd !== null)
    .sort((a, b) => (b.microUsd ?? 0) - (a.microUsd ?? 0))
  const out = new Map<string, Series>()
  for (const m of models) {
    const i = ranked.indexOf(m)
    out.set(m.model, i >= 0 && i < 3 ? ((i + 1) as Series) : 4)
  }
  return out
}
