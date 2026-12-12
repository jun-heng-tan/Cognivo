import type { ProjectRow } from '@shared/ipc-contract'
import { DataTable, type DataTableColumn, type DataTableSort } from '../../components/ui/DataTable'
import { Panel } from '../../components/ui/Panel'
import { Tooltip } from '../../components/ui/Tooltip'
import {
  NOT_AVAILABLE,
  formatChange,
  formatCount,
  formatDateTime,
  formatRelative,
  formatTokens,
  formatUsd,
  reasonText
} from '../../lib/format'
import { CHANGE_REASON, CostCell, Dash, KindBadge, RatingCell } from './cells'
import { hasUsage } from './rows'
import type { ProjectSort } from './useProjectsState'

function ChangeCell({ row }: { row: ProjectRow }): React.JSX.Element {
  const change = row.change
  if (!change) return <Dash />
  if (change.value === null)
    return (
      <Tooltip tip={CHANGE_REASON[change.reason ?? 'no_previous']}>
        <Dash why="Not compared" />
      </Tooltip>
    )
  return (
    <Tooltip
      tip={
        change.previousMicroUsd === null
          ? 'Previous period: not available'
          : `Previous period: ${formatUsd(change.previousMicroUsd)}`
      }
    >
      <span className="whitespace-nowrap">{formatChange(change.value)}</span>
    </Tooltip>
  )
}

const count = (n: number | null): React.ReactNode => (n === null ? <Dash /> : formatCount(n))

function columns(now: number): DataTableColumn<ProjectRow>[] {
  return [
    {
      key: 'name',
      header: 'Project',
      sortable: true,
      render: (r) => (
        <span className="inline-flex flex-wrap items-baseline">
          <b>{r.name}</b>
          <KindBadge kind={r.kind} />
        </span>
      )
    },
    {
      key: 'cost',
      header: 'Cost',
      numeric: true,
      sortable: true,
      render: (r) => (r.cost ? <CostCell cost={r.cost} /> : <Dash />)
    },
    {
      key: 'change',
      header: 'vs previous',
      numeric: true,
      sortable: true,
      render: (r) => <ChangeCell row={r} />
    },
    {
      key: 'tokens',
      header: 'Tokens',
      numeric: true,
      sortable: true,
      render: (r) =>
        !hasUsage(r) ? (
          <Dash />
        ) : r.tokens === null ? (
          <span className="text-ink-muted">
            {NOT_AVAILABLE} <span className="text-xs">{reasonText('incomplete')}</span>
          </span>
        ) : (
          <span title={formatTokens(r.tokens)}>{formatTokens(r.tokens, true)}</span>
        )
    },
    {
      key: 'sessions',
      header: 'Sessions',
      numeric: true,
      sortable: true,
      render: (r) => count(r.sessions)
    },
    {
      key: 'activeDays',
      header: 'Active days',
      numeric: true,
      sortable: true,
      render: (r) => count(r.activeDays)
    },
    {
      key: 'lastActivity',
      header: 'Last activity',
      numeric: true,
      sortable: true,
      render: (r) =>
        r.lastActivity === null ? (
          <Dash why="No activity yet" />
        ) : (
          <span className="whitespace-nowrap" title={formatDateTime(r.lastActivity)}>
            {formatRelative(r.lastActivity, now)}
          </span>
        )
    },
    {
      key: 'rating',
      header: 'Avg rating',
      numeric: true,
      sortable: true,
      render: (r) => <RatingCell rating={r.rating} />
    }
  ]
}

export interface ProjectListProps {
  /** Already filtered and sorted. */
  rows: readonly ProjectRow[]
  sort: ProjectSort
  onSortChange: (sort: DataTableSort) => void
  onOpen: (name: string) => void
  /** For "3 days ago". */
  now: number
}

/** The Projects table: one row per project, every column sortable, a row opens the project. */
export function ProjectList({
  rows,
  sort,
  onSortChange,
  onOpen,
  now
}: ProjectListProps): React.JSX.Element {
  return (
    <Panel>
      <DataTable
        caption="Projects in this period. Select a project to open it."
        columns={columns(now)}
        rows={rows}
        getRowKey={(r) => r.name}
        sort={sort}
        onSortChange={onSortChange}
        onRowOpen={(r) => onOpen(r.name)}
      />
    </Panel>
  )
}
