import type { ProjectDetail } from '@shared/ipc-contract'
import { DataTable } from '@renderer/components/ui/DataTable'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Money } from '@renderer/components/domain/Money'
import { Panel } from '@renderer/components/ui/Panel'
import { formatCount } from '@renderer/lib/format'

const UNKNOWN_TYPE_KEY = '\u0000unknown'

/** The project's top skills (read-only, PD8) and the subagent types it ran, with counts. */
export function ToolingTab({ data }: { data: ProjectDetail }): React.JSX.Element {
  return (
    <div className="grid gap-4 narrow:grid-cols-2">
      <Panel title="Skills" aside={<span className="text-sm text-ink-muted">Top 5 by uses</span>}>
        {data.skills.length === 0 ? (
          <EmptyState title="No skills used" headingLevel={3}>
            No skill was called in this period.
          </EmptyState>
        ) : (
          <>
            <DataTable
              caption="Skills used in this project's sessions"
              getRowKey={(r) => r.skill}
              rows={data.skills}
              columns={[
                { key: 'skill', header: 'Skill', render: (r) => <b>{r.skill}</b> },
                { key: 'uses', header: 'Uses', numeric: true, render: (r) => formatCount(r.uses) },
                {
                  key: 'sessions',
                  header: 'Sessions',
                  numeric: true,
                  render: (r) => formatCount(r.sessions)
                },
                {
                  key: 'cost',
                  header: 'Attributed cost',
                  numeric: true,
                  render: (r) => (
                    <Money microUsd={r.cost.value} label={r.cost.label} reason={r.cost.reason} />
                  )
                }
              ]}
            />
            <p className="mt-3 mb-0 text-sm text-ink-muted">
              Attributed cost follows the skill attribution in a session&apos;s detail. Skills
              cannot be opened in Sessions yet.
            </p>
          </>
        )}
      </Panel>
      <Panel title="Subagents">
        {data.subagents.length === 0 ? (
          <EmptyState title="No subagents ran" headingLevel={3}>
            No subagent ran in this period.
          </EmptyState>
        ) : (
          <>
            <DataTable
              caption="Subagent types run in this project's sessions"
              getRowKey={(r) => r.type ?? UNKNOWN_TYPE_KEY}
              rows={data.subagents}
              columns={[
                {
                  key: 'type',
                  header: 'Type',
                  render: (r) =>
                    r.type === null ? (
                      <i className="text-ink-muted">Unknown type</i>
                    ) : (
                      <b>{r.type}</b>
                    )
                },
                { key: 'runs', header: 'Runs', numeric: true, render: (r) => formatCount(r.runs) }
              ]}
            />
            <p className="mt-3 mb-0 text-sm text-ink-muted">
              Counts only: runs with at least one response in this period.
            </p>
          </>
        )}
      </Panel>
    </div>
  )
}
