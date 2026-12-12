import type { ProjectBreakdownRow, ProjectDetail } from '@shared/ipc-contract'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Panel } from '@renderer/components/ui/Panel'
import { formatCount, formatTokens, NOT_AVAILABLE, reasonText } from '@renderer/lib/format'
import { CostCell, RatingCell } from '../cells'
import { MAX_FILTER_NAME, type BreakdownKind } from './sessionsFilter'

const NONE_KEY = '\u0000none'

const KIND = {
  task: {
    title: 'By task',
    header: 'Task',
    plural: 'tasks',
    none: 'Sessions without a task',
    note: 'Each session has at most one task, so these rows add up to the project total.'
  },
  taskType: {
    title: 'By task type',
    header: 'Task type',
    plural: 'task types',
    none: 'Sessions without a task type',
    note: 'A session can have several task types and counts in each, so these rows can add up to more than the project total.'
  },
  tag: {
    title: 'By tag',
    header: 'Tag',
    plural: 'tags',
    none: 'Sessions without a tag',
    note: 'A session can have several tags and counts in each, so these rows can add up to more than the project total.'
  }
} as const satisfies Record<BreakdownKind, unknown>

function Breakdown({
  kind,
  rows,
  openable,
  onOpen
}: {
  kind: BreakdownKind
  rows: readonly ProjectBreakdownRow[]
  openable: boolean
  onOpen: (kind: BreakdownKind, value: string) => void
}): React.JSX.Element {
  const k = KIND[kind]
  return (
    <Panel title={k.title}>
      <DataTable
        caption={`The ${k.plural} of this project. Select a row to see its sessions.`}
        getRowKey={(r) => r.name ?? NONE_KEY}
        rows={rows}
        canOpen={(r) => openable && r.name !== null && r.name.length <= MAX_FILTER_NAME}
        onRowOpen={(r) => {
          if (r.name !== null) onOpen(kind, r.name)
        }}
        columns={[
          {
            key: 'name',
            header: k.header,
            render: (r) =>
              r.name === null ? (
                <i className="text-ink-muted" title={k.none}>
                  None
                </i>
              ) : (
                <b>{r.name}</b>
              )
          },
          {
            key: 'sessions',
            header: 'Sessions',
            numeric: true,
            render: (r) => formatCount(r.sessions)
          },
          { key: 'cost', header: 'Cost', numeric: true, render: (r) => <CostCell cost={r.cost} /> },
          {
            key: 'tokens',
            header: 'Tokens',
            numeric: true,
            render: (r) =>
              r.tokens === null ? (
                <span className="text-ink-muted">
                  {NOT_AVAILABLE} <span className="text-xs">{reasonText('incomplete')}</span>
                </span>
              ) : (
                <span title={formatTokens(r.tokens)}>{formatTokens(r.tokens, true)}</span>
              )
          },
          {
            key: 'rating',
            header: 'Avg rating',
            numeric: true,
            render: (r) => <RatingCell rating={r.rating} />
          }
        ]}
      />
      <p className="mt-3 mb-0 text-sm text-ink-muted">{k.note}</p>
    </Panel>
  )
}

/** Tasks, task types and tags of the project; a row opens Sessions filtered to it (PD9). */
export function BreakdownsTab({
  data,
  onOpen
}: {
  data: ProjectDetail
  onOpen: (kind: BreakdownKind, value: string) => void
}): React.JSX.Element {
  const openable = data.name.length <= MAX_FILTER_NAME
  const hasNone = [data.byTask, data.byTaskType, data.byTag].some((rows) =>
    rows.some((r) => r.name === null)
  )
  const empty = (rows: readonly ProjectBreakdownRow[]): boolean => rows.length === 0
  return (
    <div className="flex flex-col gap-4">
      {empty(data.byTask) ? null : (
        <Breakdown kind="task" rows={data.byTask} openable={openable} onOpen={onOpen} />
      )}
      <div className="grid gap-4 narrow:grid-cols-2">
        {empty(data.byTaskType) ? null : (
          <Breakdown kind="taskType" rows={data.byTaskType} openable={openable} onOpen={onOpen} />
        )}
        {empty(data.byTag) ? null : (
          <Breakdown kind="tag" rows={data.byTag} openable={openable} onOpen={onOpen} />
        )}
      </div>
      <div className="flex flex-col gap-1 text-sm text-ink-muted">
        {!openable ? (
          <p className="m-0">This project&apos;s name is too long to filter Sessions by.</p>
        ) : null}
        {hasNone ? (
          <p className="m-0">
            The None rows cannot be opened, because Sessions cannot filter on a missing value.
          </p>
        ) : null}
        <p className="m-0">
          Sessions filters by start date, so its counts can differ slightly for sessions that cross
          the edge of this period.
        </p>
      </div>
    </div>
  )
}
