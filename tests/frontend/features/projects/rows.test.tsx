import { describe, expect, it } from 'vitest'
import type { ProjectRow } from '@shared/ipc-contract'
import { matchesProjectSearch } from '@shared/projects'
import { filterProjects, isPartial, sortProjects } from '@renderer/features/projects/rows'
import type { ProjectSortKey } from '@renderer/features/projects/useProjectsState'

const row = (name: string, extra: Partial<ProjectRow> = {}): ProjectRow => ({
  name,
  kind: 'normal',
  cost: { microUsd: 1_000_000, label: 'estimated', unpricedCount: 0, incompleteCount: 0 },
  change: { value: 0.1, previousMicroUsd: 900_000 },
  tokens: 1000,
  sessions: 1,
  activeDays: 1,
  lastActivity: '2026-11-01T10:00:00.000Z',
  rating: { avg: 3, rated: 1, of: 1 },
  ...extra
})

const noUsage = (name: string, lastActivity: string | null = null): ProjectRow =>
  row(name, {
    kind: lastActivity ? 'normal' : 'unused',
    cost: null,
    change: null,
    tokens: null,
    sessions: null,
    activeDays: null,
    rating: null,
    lastActivity
  })

const names = (rows: ProjectRow[]): string[] => rows.map((r) => r.name)

describe('project search', () => {
  it('matches a trimmed substring, ignoring case; empty matches all', () => {
    expect(matchesProjectSearch('Payments-API', '  api ')).toBe(true)
    expect(matchesProjectSearch('web', 'api')).toBe(false)
    expect(matchesProjectSearch('web', '   ')).toBe(true)
    expect(names(filterProjects([row('Alpha'), row('beta')], 'ALP'))).toEqual(['Alpha'])
  })
})

describe('sortProjects', () => {
  const big = row('big', {
    cost: { microUsd: 9_000_000, label: 'estimated', unpricedCount: 0, incompleteCount: 0 },
    change: { value: -0.5, previousMicroUsd: 18_000_000 },
    tokens: 9000,
    sessions: 9,
    activeDays: 4,
    lastActivity: '2026-11-03T10:00:00.000Z',
    rating: { avg: 5, rated: 2, of: 9 }
  })
  const small = row('small')
  const nullCost = row('unpriced', {
    cost: {
      microUsd: null,
      label: 'estimated',
      reason: 'unpriced',
      unpricedCount: 3,
      incompleteCount: 0
    },
    change: { value: null, previousMicroUsd: null, reason: 'partial' },
    tokens: null,
    rating: { avg: null, rated: 0, of: 1 }
  })
  const idle = noUsage('idle', '2026-10-01T10:00:00.000Z')
  const unused = noUsage('unused')
  const all = [unused, small, idle, nullCost, big]

  it('cost descending gives main order: value, null cost, no usage, ties by name', () => {
    expect(names(sortProjects(all, { key: 'cost', direction: 'descending' }))).toEqual([
      'big',
      'small',
      'unpriced',
      'idle',
      'unused'
    ])
  })

  it.each<ProjectSortKey>(['cost', 'change', 'tokens', 'sessions', 'activeDays', 'rating'])(
    '%s keeps missing values last in both directions',
    (key) => {
      const asc = names(sortProjects(all, { key, direction: 'ascending' }))
      const desc = names(sortProjects(all, { key, direction: 'descending' }))
      expect(asc.slice(-2)).toEqual(['idle', 'unused'])
      expect(desc.slice(-2)).toEqual(['idle', 'unused'])
      expect(asc.indexOf('big')).toBeGreaterThan(-1)
      expect(desc.indexOf('big')).toBe(key === 'change' ? 1 : 0)
    }
  )

  it('sorts by name either way, ignoring case', () => {
    const rows = [row('beta'), row('Alpha'), row('gamma')]
    expect(names(sortProjects(rows, { key: 'name', direction: 'ascending' }))).toEqual([
      'Alpha',
      'beta',
      'gamma'
    ])
    expect(names(sortProjects(rows, { key: 'name', direction: 'descending' }))).toEqual([
      'gamma',
      'beta',
      'Alpha'
    ])
  })

  it('sorts last activity by time, never-active last', () => {
    expect(names(sortProjects(all, { key: 'lastActivity', direction: 'descending' }))).toEqual([
      'big',
      'small',
      'unpriced',
      'idle',
      'unused'
    ])
    expect(names(sortProjects(all, { key: 'lastActivity', direction: 'ascending' })).at(-1)).toBe(
      'unused'
    )
  })

  it('breaks ties by name', () => {
    const rows = [row('b'), row('a'), row('c')]
    expect(names(sortProjects(rows, { key: 'tokens', direction: 'descending' }))).toEqual([
      'a',
      'b',
      'c'
    ])
  })

  it('isPartial: a value plus a reason', () => {
    expect(isPartial(small.cost!)).toBe(false)
    expect(isPartial(nullCost.cost!)).toBe(false)
    expect(
      isPartial({
        microUsd: 5,
        label: 'estimated',
        reason: 'incomplete',
        unpricedCount: 0,
        incompleteCount: 2
      })
    ).toBe(true)
  })
})
