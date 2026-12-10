// The turn list's filter predicate (spec §7.2), shared so main (file present) and the renderer (file missing,
// stored figures only) keep exactly the same turns.
import type { EntryKind, TurnFigureRow, TurnFilters } from './ipc-contract'

export const NO_TURN_FILTERS: TurnFilters = {
  prompts: false,
  slash: false,
  toolCalls: false,
  tools: [],
  errors: false,
  subagents: false,
  compaction: false
}

export const isTurnFiltered = (f: TurnFilters): boolean =>
  f.prompts ||
  f.slash ||
  f.toolCalls ||
  f.tools.length > 0 ||
  f.errors ||
  f.subagents ||
  f.compaction

/** What a filter needs to know about one turn. `kinds` is null when the file is missing. */
export interface TurnFacts {
  turnId: string | null
  kinds: EntryKind[] | null
  /** null when the turn was written after the last sync: it fails every filter that needs figures. */
  figures: TurnFigureRow | null
}

/** True when the turn passes every active filter. */
export function matchesTurn(f: TurnFilters, t: TurnFacts): boolean {
  const { kinds, figures } = t
  if (f.prompts && !(kinds ? kinds.includes('prompt') : t.turnId !== null)) return false
  if (f.slash && !(kinds?.includes('slash') ?? false)) return false
  if (f.tools.length > 0) {
    if (!figures || !figures.tools.some((x) => f.tools.includes(x.name))) return false
  } else if (f.toolCalls) {
    if (!((figures?.toolCalls ?? 0) > 0 || (kinds?.includes('tool_call') ?? false))) return false
  }
  if (f.errors && !(figures && figures.erroredTools.length > 0)) return false
  if (f.subagents && !(figures && figures.subagentRuns.length > 0)) return false
  if (f.compaction && !(figures?.hasCompaction || (kinds?.includes('compaction') ?? false)))
    return false
  return true
}
