import type {
  ProjectChangeReason,
  ProjectCost,
  ProjectKind,
  ProjectRow
} from '@shared/ipc-contract'
import { DataTable, type DataTableColumn, type DataTableSort } from '../../components/ui/DataTable'
import { Money } from '../../components/ui/Money'
import { Panel } from '../../components/ui/Panel'
import { Tooltip } from '../../components/ui/Tooltip'
import {
  NOT_AVAILABLE,
  formatChange,
  formatCount,
  formatDateTime,
  formatRating,
  formatRelative,
  formatTokens,
  formatUsd,
  reasonText
} from '../../lib/format'
import { hasUsage, isPartial } from './rows'
import type { ProjectSort } from './useProjectsState'

export const NO_USAGE = 'No usage in this period'

export const CHANGE_REASON: Record<ProjectChangeReason, string> = {
  all_time: 'No earlier period to compare with All history.',
  no_previous: 'The previous period has no cost to compare with.',
  partial:
    'Not compared, because a cost in this period or the previous one is partial or not available.'
}

const KIND_BADGE: Record<Exclude<ProjectKind, 'normal'>, { word: string; title: string }> = {
  unknown: {
    word: 'Unknown folder',
    title: 'Sessions whose working folder was not recorded.'
  },
  unused: { word: 'Unused', title: 'Added in Settings → Labels. No session uses it yet.' }
}

const responses = (n: number): string => `${formatCount(n)} ${n === 1 ? 'response' : 'responses'}`

/** Why a cost with a value is partial: the messages left out of it. */
export function partialText(cost: ProjectCost): string {
  const parts: string[] = []
  if (cost.unpricedCount > 0)
    parts.push(
      `${responses(cost.unpricedCount)} ${cost.unpricedCount === 1 ? 'uses' : 'use'} a model with no price and ${cost.unpricedCount === 1 ? 'is' : 'are'} left out.`
    )
  if (cost.incompleteCount > 0)
    parts.push(
      `${responses(cost.incompleteCount)} ${cost.incompleteCount === 1 ? 'is' : 'are'} missing token counts and ${cost.incompleteCount === 1 ? 'is' : 'are'} left out.`
    )
  if (parts.length === 0) parts.push(`${reasonText(cost.reason) ?? 'Some responses'} left out.`)
  return `Partial cost: ${parts.join(' ')} The real cost is higher.`
}

/** A dash for a value the project does not have in this period; the reason is read out. */
function Dash({ why = NO_USAGE }: { why?: string }): React.JSX.Element {
  return (
    <span className="text-ink-muted">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{why}</span>
    </span>
  )
}

function KindBadge({ kind }: { kind: ProjectKind }): React.JSX.Element | null {
  if (kind === 'normal') return null
  const b = KIND_BADGE[kind]
  return (
    <span
      title={b.title}
      className="ml-1.5 shrink-0 rounded-small border border-dashed border-ink-muted px-1.5 text-2xs font-semibold whitespace-nowrap text-ink-muted"
    >
      {b.word}
    </span>
  )
}

function CostCell({ cost }: { cost: ProjectCost }): React.JSX.Element {
  return (
    <span className="inline-flex flex-wrap items-baseline justify-end gap-1.5">
      <Money microUsd={cost.microUsd} label={cost.label} reason={cost.reason} />
      {isPartial(cost) ? (
        <Tooltip
          tip={partialText(cost)}
          className="cursor-help rounded-small bg-warn-soft px-1.5 text-2xs font-semibold text-on-warn-soft"
        >
          partial
        </Tooltip>
      ) : null}
    </span>
  )
}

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

function RatingCell({ row }: { row: ProjectRow }): React.JSX.Element {
  const r = row.rating
  if (!r) return <Dash />
  if (r.avg === null)
    return (
      <Tooltip
        tip={
          r.of === 1
            ? 'The 1 session is not rated'
            : `None of the ${formatCount(r.of)} sessions is rated`
        }
      >
        <Dash why="Not rated" />
      </Tooltip>
    )
  return (
    <Tooltip tip={`${formatCount(r.rated)} of ${formatCount(r.of)} sessions rated`}>
      <span className="whitespace-nowrap">{formatRating(r.avg)} / 5</span>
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
      render: (r) => <RatingCell row={r} />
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
