import type { SessionListQuery } from '../../../../shared/ipc-contract'
import { formatDate } from '../../lib/format'
import { fromYmd } from '../../lib/dates'
import { SORT_LABELS } from './SessionFilters'
import type { SessionsFilters } from './useSessionsState'

export interface AppliedFiltersProps {
  query: SessionListQuery
  onChange: (patch: Partial<SessionsFilters>) => void
  onClear: () => void
}

const day = (ymd: string): string => formatDate(fromYmd(ymd).toISOString())

function dateLabel(from: string | null, to: string | null): string {
  if (from !== null && to !== null) return `${day(from)} to ${day(to)}`
  return from !== null ? `From ${day(from)}` : `Up to ${day(to!)}`
}

/** One removable chip per applied filter, plus a non-default sort, and Clear all. */
export function AppliedFilters({
  query,
  onChange,
  onClear
}: AppliedFiltersProps): React.JSX.Element | null {
  const chips: { key: string; label: string; value: string; remove: () => void }[] = []
  for (const p of query.projects) {
    chips.push({
      key: `p:${p}`,
      label: 'Project',
      value: p,
      remove: () => onChange({ projects: query.projects.filter((x) => x !== p) })
    })
  }
  for (const m of query.models) {
    chips.push({
      key: `m:${m}`,
      label: 'Model',
      value: m,
      remove: () => onChange({ models: query.models.filter((x) => x !== m) })
    })
  }
  const named = (key: 'taskTypes' | 'tasks' | 'tags', label: string): void => {
    for (const v of query[key]) {
      chips.push({
        key: `${key}:${v}`,
        label,
        value: v,
        remove: () => onChange({ [key]: query[key].filter((x) => x !== v) })
      })
    }
  }
  named('taskTypes', 'Task type')
  named('tasks', 'Task')
  named('tags', 'Tag')
  if (query.rating !== null) {
    const r = query.rating
    chips.push({
      key: 'rating',
      label: 'Rating',
      value:
        r === 'not_rated' ? 'Not rated' : r.min === r.max ? `${r.min}` : `${r.min} to ${r.max}`,
      remove: () => onChange({ rating: null })
    })
  }
  if (query.from !== null || query.to !== null) {
    chips.push({
      key: 'date',
      label: 'Date',
      value: dateLabel(query.from, query.to),
      remove: () => onChange({ from: null, to: null })
    })
  }
  if (query.sort !== 'start') {
    chips.push({
      key: 'sort',
      label: 'Sort',
      value: SORT_LABELS[query.sort],
      remove: () => onChange({ sort: 'start' })
    })
  }
  if (chips.length === 0) return null
  return (
    <ul
      aria-label="Applied filters"
      className="m-0 flex list-none flex-wrap items-center gap-2 p-0"
    >
      {chips.map((c) => (
        <li
          key={c.key}
          className="inline-flex items-center gap-1 rounded-pill border border-accent bg-accent-soft py-1 pr-2 pl-3 text-sm text-accent-strong"
        >
          <span className="text-2xs font-semibold text-ink-muted">{c.label}</span>
          {c.value}
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent px-1 text-inherit"
            aria-label={`Remove ${c.label.toLowerCase()} ${c.value}`}
            onClick={c.remove}
          >
            ✕
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          className="cursor-pointer rounded-control border border-rule bg-panel px-2.5 py-1 text-sm text-ink hover:bg-accent-soft"
          onClick={onClear}
        >
          Clear all
        </button>
      </li>
    </ul>
  )
}
