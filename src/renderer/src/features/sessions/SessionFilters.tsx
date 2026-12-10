import { useEffect, useId, useRef, useState } from 'react'
import type {
  RatingFilter,
  SessionListPage,
  SessionListQuery,
  SessionSort
} from '../../../../shared/ipc-contract'
import { Button } from '../../components/ui/Button'
import { Chip, ChipGroup } from '../../components/ui/Chip'
import type { SessionsFilters } from './useSessionsState'
import { activeFilterCount } from './useSessionsState'

export const SORT_LABELS: Record<SessionSort, string> = {
  start: 'Start date',
  cost: 'Estimated cost',
  tokens: 'Total tokens',
  errors: 'Errored tool calls',
  rating: 'Rating'
}

export interface SessionFiltersProps {
  query: SessionListQuery
  options: SessionListPage['options']
  /** Matching sessions for the current filters, once loaded. */
  total: number | null
  onChange: (patch: Partial<SessionsFilters>) => void
  onClear: () => void
}

const toggle = (list: string[], v: string): string[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v]

const DATE_INPUT =
  'min-h-(--control-height) rounded-control border border-control-border bg-panel px-3 py-2 text-ink'

/** The Filter button and its panel: project, model, start-date range and sort. Changes apply at once. */
export function SessionFilters({
  query,
  options,
  total,
  onChange,
  onClear
}: SessionFiltersProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const fromId = useId()
  const toId = useId()
  const errorId = useId()
  const count = activeFilterCount(query)

  // Typed dates stay here until they form a valid range; only then do they filter.
  const [from, setFrom] = useState(query.from ?? '')
  const [to, setTo] = useState(query.to ?? '')
  // When the applied range changes from outside (chip removed, Clear all), reset what is typed.
  const [applied, setApplied] = useState({ from: query.from, to: query.to })
  if (applied.from !== query.from || applied.to !== query.to) {
    setApplied({ from: query.from, to: query.to })
    setFrom(query.from ?? '')
    setTo(query.to ?? '')
  }
  const rangeInvalid = from !== '' && to !== '' && from > to

  function setDates(f: string, t: string): void {
    setFrom(f)
    setTo(t)
    if (f !== '' && t !== '' && f > t) return
    onChange({ from: f === '' ? null : f, to: t === '' ? null : t })
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    const onDown = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative">
      <Button
        ref={buttonRef}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          className="size-[15px] flex-none"
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <path d="M3 5h18M6 12h12M10 19h4" />
        </svg>
        Filter
        {count > 0 ? (
          <span
            className="min-w-[18px] rounded-pill bg-accent px-1.5 text-center text-2xs leading-[18px] text-accent-ink"
            aria-label={`${count} applied`}
          >
            {count}
          </span>
        ) : null}
      </Button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Filters"
          className="absolute top-[calc(100%+8px)] right-0 z-30 flex max-h-[min(620px,78vh)] w-[min(640px,calc(100vw-32px))] flex-col rounded-panel border border-rule bg-panel shadow-overlay max-narrow:left-0"
        >
          <div className="overflow-y-auto px-5 pt-2 pb-1">
            <FilterGroup title="Project">
              {options.projects.length === 0 ? (
                <p className="m-0 text-sm text-ink-muted">No projects yet.</p>
              ) : (
                <ChipGroup label="Project">
                  {options.projects.map((p) => (
                    <Chip
                      key={p}
                      selected={query.projects.includes(p)}
                      onClick={() => onChange({ projects: toggle(query.projects, p) })}
                    >
                      {p}
                    </Chip>
                  ))}
                </ChipGroup>
              )}
            </FilterGroup>
            <FilterGroup title="Model">
              {options.models.length === 0 ? (
                <p className="m-0 text-sm text-ink-muted">No models recorded yet.</p>
              ) : (
                <ChipGroup label="Model">
                  {options.models.map((m) => (
                    <Chip
                      key={m}
                      selected={query.models.includes(m)}
                      onClick={() => onChange({ models: toggle(query.models, m) })}
                    >
                      {m}
                    </Chip>
                  ))}
                </ChipGroup>
              )}
            </FilterGroup>
            <NameChips
              title="Task type"
              hint="A session matches if it has any of the chosen types."
              names={options.taskTypes}
              chosen={query.taskTypes}
              empty="No task types yet. Add them on a session."
              onChange={(taskTypes) => onChange({ taskTypes })}
            />
            <NameChips
              title="Task"
              names={options.tasks}
              chosen={query.tasks}
              empty="No tasks yet. Add one on a session."
              onChange={(tasks) => onChange({ tasks })}
            />
            <NameChips
              title="Tag"
              hint="A session matches if it has any of the chosen tags."
              names={options.tags}
              chosen={query.tags}
              empty="No tags yet. Add them on a session."
              onChange={(tags) => onChange({ tags })}
            />
            <FilterGroup title="Rating">
              <RatingRange value={query.rating} onChange={(rating) => onChange({ rating })} />
            </FilterGroup>
            <FilterGroup title="Date range (session start)">
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor={fromId} className="flex items-center gap-2">
                  From
                  <input
                    id={fromId}
                    type="date"
                    className={DATE_INPUT}
                    value={from}
                    aria-invalid={rangeInvalid}
                    aria-describedby={rangeInvalid ? errorId : undefined}
                    onChange={(e) => setDates(e.target.value, to)}
                  />
                </label>
                <label htmlFor={toId} className="flex items-center gap-2">
                  To
                  <input
                    id={toId}
                    type="date"
                    className={DATE_INPUT}
                    value={to}
                    aria-invalid={rangeInvalid}
                    aria-describedby={rangeInvalid ? errorId : undefined}
                    onChange={(e) => setDates(from, e.target.value)}
                  />
                </label>
              </div>
              {rangeInvalid ? (
                <p id={errorId} className="mt-2 mb-0 text-sm text-warn">
                  The From date is after the To date. Change one of them to filter by date.
                </p>
              ) : (
                <p className="mt-2 mb-0 text-xs text-ink-muted">
                  Both are optional and include the whole day.
                </p>
              )}
            </FilterGroup>
            <FilterGroup title="Sort by">
              <div role="radiogroup" aria-label="Sort by" className="flex flex-wrap gap-2">
                {(Object.keys(SORT_LABELS) as SessionSort[]).map((s) => (
                  <Chip
                    key={s}
                    semantics="radio"
                    selected={query.sort === s}
                    onClick={() => onChange({ sort: s })}
                  >
                    {SORT_LABELS[s]}
                  </Chip>
                ))}
              </div>
            </FilterGroup>
          </div>
          <div className="flex items-center gap-2.5 border-t border-rule px-5 py-3">
            <Button
              variant="primary"
              onClick={() => {
                setOpen(false)
                buttonRef.current?.focus()
              }}
            >
              {total === null
                ? 'Show results'
                : `Show ${total} ${total === 1 ? 'result' : 'results'}`}
            </Button>
            <Button onClick={onClear}>Clear all</Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function NameChips({
  title,
  hint,
  names,
  chosen,
  empty,
  onChange
}: {
  title: string
  hint?: string
  names: readonly string[]
  chosen: readonly string[]
  empty: string
  onChange: (next: string[]) => void
}): React.JSX.Element {
  return (
    <FilterGroup title={title}>
      {names.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">{empty}</p>
      ) : (
        <>
          <ChipGroup label={title}>
            {names.map((n) => (
              <Chip
                key={n}
                selected={chosen.includes(n)}
                onClick={() => onChange(toggle([...chosen], n))}
              >
                {n}
              </Chip>
            ))}
          </ChipGroup>
          {hint ? <p className="mt-2 mb-0 text-xs text-ink-muted">{hint}</p> : null}
        </>
      )}
    </FilterGroup>
  )
}

const SCORES = ['1', '2', '3', '4', '5'] as const

/** Lowest and highest rating (each optional), or "Not rated" on its own. Never treats Not rated as 0. */
function RatingRange({
  value,
  onChange
}: {
  value: RatingFilter
  onChange: (next: RatingFilter) => void
}): React.JSX.Element {
  const lowId = useId()
  const highId = useId()
  const notRated = value === 'not_rated'
  const range = value !== null && value !== 'not_rated' ? value : null
  const low = range && range.min > 1 ? String(range.min) : ''
  const high = range && range.max < 5 ? String(range.max) : ''

  function set(nextLow: string, nextHigh: string): void {
    if (nextLow === '' && nextHigh === '') return onChange(null)
    let min = nextLow === '' ? 1 : Number(nextLow)
    let max = nextHigh === '' ? 5 : Number(nextHigh)
    // Keep the range valid: the field just changed wins.
    if (min > max) {
      if (nextLow !== low) max = min
      else min = max
    }
    onChange({ min, max })
  }

  const select = (id: string, label: string, v: string, other: (x: string) => void) => (
    <label htmlFor={id} className="flex items-center gap-2">
      {label}
      <select
        id={id}
        className={DATE_INPUT}
        value={v}
        disabled={notRated}
        onChange={(e) => other(e.target.value)}
      >
        <option value="">Any</option>
        {SCORES.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {select(lowId, 'Lowest', low, (x) => set(x, high))}
        {select(highId, 'Highest', high, (x) => set(low, x))}
        <Chip selected={notRated} onClick={() => onChange(notRated ? null : 'not_rated')}>
          Not rated
        </Chip>
      </div>
      <p className="mt-2 mb-0 text-xs text-ink-muted">
        1 = Poor, 5 = Excellent. A rating range leaves out sessions that are not rated.
      </p>
    </>
  )
}

function FilterGroup({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <fieldset className="m-0 my-3 border-0 p-0">
      <legend className="mb-1 p-0 text-base font-bold">{title}</legend>
      <div className="border-t border-rule pt-2.5">{children}</div>
    </fieldset>
  )
}
