import type { ProjectCost, ProjectRow } from '@shared/ipc-contract'
import { matchesProjectSearch } from '@shared/projects'
import type { ProjectSort, ProjectSortKey } from './useProjectsState'

// The renderer only filters and re-orders the rows main computed (PD15).

/** True when the project has usage in the range; otherwise its figures are dashes. */
export function hasUsage(row: ProjectRow): boolean {
  return row.sessions !== null
}

/** A cost with a value that leaves out unpriced or incomplete messages. */
export function isPartial(cost: ProjectCost): boolean {
  return cost.microUsd !== null && cost.reason !== undefined
}

export function filterProjects(rows: readonly ProjectRow[], search: string): ProjectRow[] {
  return rows.filter((r) => matchesProjectSearch(r.name, search))
}

// Tier 0: has the value. Tier 1: has usage, but the value is null. Tier 2: no usage (or never active).
type Keyed = { tier: 0 | 1 | 2; value: number | string }

function keyOf(row: ProjectRow, key: ProjectSortKey): Keyed {
  const used = hasUsage(row)
  const num = (v: number | null | undefined): Keyed =>
    v !== null && v !== undefined ? { tier: 0, value: v } : { tier: used ? 1 : 2, value: 0 }
  switch (key) {
    case 'name':
      return { tier: 0, value: row.name }
    case 'cost':
      return num(row.cost?.microUsd)
    case 'change':
      return num(row.change?.value)
    case 'tokens':
      return num(row.tokens)
    case 'sessions':
      return num(row.sessions)
    case 'activeDays':
      return num(row.activeDays)
    case 'lastActivity':
      return row.lastActivity === null
        ? { tier: 2, value: 0 }
        : { tier: 0, value: Date.parse(row.lastActivity) }
    case 'rating':
      return num(row.rating?.avg)
  }
}

const byName = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: 'base' })

/**
 * Sorts by one column. Missing values go last in both directions (value, then usage with no value, then
 * no usage); ties by name. Cost descending gives main's own order.
 */
export function sortProjects(rows: readonly ProjectRow[], sort: ProjectSort): ProjectRow[] {
  const dir = sort.direction === 'ascending' ? 1 : -1
  return rows
    .map((row) => ({ row, k: keyOf(row, sort.key) }))
    .sort((a, b) => {
      if (a.k.tier !== b.k.tier) return a.k.tier - b.k.tier
      const x = a.k.value
      const y = b.k.value
      const c =
        typeof x === 'string' && typeof y === 'string'
          ? byName(x, y)
          : (x as number) < (y as number)
            ? -1
            : (x as number) > (y as number)
              ? 1
              : 0
      return c * dir || byName(a.row.name, b.row.name)
    })
    .map((e) => e.row)
}
