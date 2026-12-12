import { useState } from 'react'
import type { ProjectDetail, ProjectSessionRow } from '@shared/ipc-contract'
import { DataTable, type DataTableColumn } from '@renderer/components/ui/DataTable'
import { Panel } from '@renderer/components/ui/Panel'
import { formatCount, formatDateTime, formatTokens } from '@renderer/lib/format'
import { CostCell, Dash } from '../cells'
import { sessionTitle } from './sessionRow'

const FIRST_ROWS = 10

const title: DataTableColumn<ProjectSessionRow> = {
  key: 'title',
  header: 'Title',
  render: (r) => <b>{sessionTitle(r)}</b>
}
const started: DataTableColumn<ProjectSessionRow> = {
  key: 'started',
  header: 'Started',
  render: (r) =>
    r.startedAt === null ? (
      <Dash why="Start not recorded" />
    ) : (
      <span className="whitespace-nowrap">{formatDateTime(r.startedAt)}</span>
    )
}
const cost: DataTableColumn<ProjectSessionRow> = {
  key: 'cost',
  header: 'Cost',
  numeric: true,
  render: (r) => <CostCell cost={r.cost} />
}
const list = (values: readonly string[], why: string): React.ReactNode =>
  values.length === 0 ? <Dash why={why} /> : values.join(', ')

/** The project's most expensive sessions and all its sessions in the period; a row opens it. */
export function SessionsTab({
  data,
  onOpenSession
}: {
  data: ProjectDetail
  onOpenSession: (sessionId: string) => void
}): React.JSX.Element {
  const [showAll, setShowAll] = useState(false)
  const all = data.sessions
  const shown = showAll ? all : all.slice(0, FIRST_ROWS)
  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Most expensive sessions"
        aside={<span className="text-sm text-ink-muted">Top 5 by cost in this period</span>}
      >
        <DataTable
          caption="The most expensive sessions of this project. Select one to open it."
          getRowKey={(r) => r.sessionId}
          rows={data.topSessions}
          onRowOpen={(r) => onOpenSession(r.sessionId)}
          columns={[title, started, cost]}
        />
      </Panel>
      <Panel
        title="Sessions"
        aside={
          <span className="text-sm text-ink-muted">
            {formatCount(all.length)} in this period · newest first
          </span>
        }
      >
        <DataTable
          caption="The sessions of this project in this period. Select one to open it."
          getRowKey={(r) => r.sessionId}
          rows={shown}
          onRowOpen={(r) => onOpenSession(r.sessionId)}
          columns={[
            title,
            started,
            {
              key: 'task',
              header: 'Task',
              render: (r) => (r.task === null ? <Dash why="No task" /> : r.task)
            },
            {
              key: 'types',
              header: 'Task types',
              render: (r) => list(r.taskTypes, 'No task type')
            },
            { key: 'tags', header: 'Tags', render: (r) => list(r.tags, 'No tag') },
            {
              key: 'rating',
              header: 'Rating',
              numeric: true,
              render: (r) =>
                r.rating === null ? (
                  <Dash why="Not rated" />
                ) : (
                  <span className="whitespace-nowrap">{r.rating} / 5</span>
                )
            },
            cost,
            {
              key: 'tokens',
              header: 'Tokens',
              numeric: true,
              render: (r) =>
                r.tokens === null ? (
                  <Dash why="Missing token counts" />
                ) : (
                  <span title={formatTokens(r.tokens)}>{formatTokens(r.tokens, true)}</span>
                )
            }
          ]}
        />
        {all.length > FIRST_ROWS ? (
          <button
            type="button"
            className="mt-3 cursor-pointer p-0 font-semibold text-accent-strong hover:underline"
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Show fewer' : `Show all ${formatCount(all.length)} sessions`}
          </button>
        ) : null}
      </Panel>
    </div>
  )
}
