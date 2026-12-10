import type { CallRow as Call, CallSort } from '../../../../../../shared/ipc-contract'
import { Banner } from '../../../../components/ui/Banner'
import { Chip, ChipGroup } from '../../../../components/ui/Chip'
import { VirtualList } from '../../../../components/ui/VirtualList'
import { NOT_AVAILABLE, formatUsd } from '../../../../lib/format'
import { NO_CALL_FILTERS, type CallFilters } from '../../useSessionsState'
import { plural } from '../values'
import { CALL_COLUMNS, CALL_HIDDEN_NARROW, CALL_ROW_HEIGHT, CallRow } from './CallRow'
import { ToolPicker } from './ToolPicker'
import { useCalls } from './useCalls'

const COST_TIP = 'Cost of the response that made the call'

const isFiltered = (f: CallFilters): boolean =>
  f.errors || f.subagents || f.rejected || f.tools.length > 0

/** A header cell that sorts; the first click on cost sorts the dearest first, like DataTable. */
function SortHeader({
  label,
  by,
  sort,
  onSort,
  title,
  right
}: {
  label: string
  by: CallSort['by']
  sort: CallSort
  onSort: (sort: CallSort) => void
  title?: string
  right?: boolean
}): React.JSX.Element {
  const active = sort.by === by
  const first: CallSort['dir'] = by === 'cost' ? 'desc' : 'asc'
  return (
    <span
      role="columnheader"
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        title={title}
        onClick={() => onSort({ by, dir: active ? (sort.dir === 'asc' ? 'desc' : 'asc') : first })}
        className={`cursor-pointer border-0 bg-transparent p-0 font-semibold hover:text-ink ${right ? 'w-full text-right' : 'text-left'} ${active ? 'text-accent-strong' : 'text-ink-muted'}`}
      >
        {label}
        {active ? ` ${sort.dir === 'asc' ? '▲' : '▼'}` : ''}
      </button>
    </span>
  )
}

export interface CallListProps {
  sessionId: string
  refreshKey: number
  filters: CallFilters
  onFilters: (filters: CallFilters) => void
  sort: CallSort
  onSort: (sort: CallSort) => void
  /** Opens a call inside its turn. */
  onOpen?: (call: Call) => void
}

/** The Calls view (spec §7.4): one row per tool call from stored figures, so it works without the source file. */
export function CallList({
  sessionId,
  refreshKey,
  filters,
  onFilters,
  sort,
  onSort,
  onOpen
}: CallListProps): React.JSX.Element {
  const state = useCalls(sessionId, filters, sort, refreshKey)
  const page = state.status === 'failed' ? null : (state.page ?? null)

  const set = (patch: Partial<CallFilters>): void => onFilters({ ...filters, ...patch })
  const filtered = isFiltered(filters)

  if (state.status === 'failed')
    return (
      <Banner tone="error">The calls could not be loaded. Choose another tab and come back.</Banner>
    )

  const r = page?.responses
  return (
    <div className="flex flex-col gap-3">
      <ChipGroup label="Call filters">
        <Chip selected={!filtered} onClick={() => onFilters(NO_CALL_FILTERS)}>
          All
        </Chip>
        <Chip selected={filters.errors} onClick={() => set({ errors: !filters.errors })}>
          Errors
        </Chip>
        <ToolPicker
          label="Tool"
          heading="Calls to any of:"
          tools={page?.toolCounts ?? []}
          picked={filters.tools}
          onChange={(tools) => set({ tools })}
        />
        <Chip selected={filters.subagents} onClick={() => set({ subagents: !filters.subagents })}>
          Subagents
        </Chip>
        <Chip selected={filters.rejected} onClick={() => set({ rejected: !filters.rejected })}>
          Rejected
        </Chip>
      </ChipGroup>

      <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted" aria-live="polite">
        {page ? (
          <>
            <span>
              {filtered
                ? `Showing ${page.rows.length} of ${plural(page.total, 'call', 'calls')}`
                : plural(page.total, 'call', 'calls')}
            </span>
            {filtered && r && page.rows.length > 0 ? (
              <span>
                Made by {plural(r.count, 'response', 'responses')} costing{' '}
                {r.cost.value !== null
                  ? `≈ ${formatUsd(r.cost.value)}`
                  : NOT_AVAILABLE.toLowerCase()}
                , each response counted once
                {r.unpriced > 0 ? ` · ${r.unpriced} unpriced left out` : ''}
              </span>
            ) : null}
          </>
        ) : (
          <span aria-busy="true">Loading the calls</span>
        )}
      </p>

      <div
        role="table"
        aria-label="Tool calls"
        className="overflow-hidden rounded-panel border border-rule bg-panel"
      >
        <div role="rowgroup">
          <div
            role="row"
            className={`${CALL_COLUMNS} h-[34px] border-b border-l-[3px] border-b-rule border-l-transparent bg-page text-xs`}
          >
            <span role="columnheader" className="font-semibold text-ink-muted">
              Tool call
            </span>
            <span role="columnheader" className="font-semibold text-ink-muted">
              Outcome
            </span>
            <span className={CALL_HIDDEN_NARROW}>
              <SortHeader label="Time" by="time" sort={sort} onSort={onSort} />
            </span>
            <span
              role="columnheader"
              className={`${CALL_HIDDEN_NARROW} font-semibold text-ink-muted`}
            >
              Turn
            </span>
            <span
              role="columnheader"
              className={`${CALL_HIDDEN_NARROW} font-semibold text-ink-muted`}
            >
              Where
            </span>
            <SortHeader
              label="Response cost"
              by="cost"
              sort={sort}
              onSort={onSort}
              title={COST_TIP}
              right
            />
          </div>
        </div>
        {page && page.rows.length === 0 ? (
          <p className="m-0 px-5 py-10 text-center text-ink-muted">No calls match these filters.</p>
        ) : (
          <VirtualList
            label="Tool calls"
            role="rowgroup"
            itemRole="presentation"
            className="h-[min(620px,calc(100vh-340px))] min-h-80"
            items={page?.rows ?? []}
            itemKey={(c) => c.toolUseId}
            itemHeight={CALL_ROW_HEIGHT}
            estimateHeight={CALL_ROW_HEIGHT}
            renderItem={(c) => <CallRow call={c} onOpen={onOpen} />}
          />
        )}
      </div>

      <p className="m-0 text-sm text-ink-muted">
        Calls are built from figures Cognivo stored, so this list works even when Claude’s file is
        missing. A call’s cost is the cost of the response that made it, including that response’s
        text and thinking. Calls that came from one response show the same figure and say how many
        share it. Totals above count each response once.
      </p>
    </div>
  )
}
