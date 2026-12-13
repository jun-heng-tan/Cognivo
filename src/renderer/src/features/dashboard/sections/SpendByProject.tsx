import type { DashboardData } from '@shared/ipc-contract'
import { DataTable } from '@renderer/components/ui/DataTable'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Panel } from '@renderer/components/ui/Panel'
import { ProgressBar } from '@renderer/components/ui/ProgressBar'
import { reasonText } from '@renderer/lib/format'
import { Money } from '@renderer/components/domain/Money'

export function SpendByProject({ data }: { data: DashboardData }): React.JSX.Element {
  return (
    <Panel title="Spend by project">
      {data.byProject.length > 0 ? (
        <DataTable
          caption="Spend by project, highest first"
          getRowKey={(r) => r.name}
          rows={data.byProject}
          columns={[
            { key: 'project', header: 'Project', render: (r) => <b>{r.name}</b> },
            {
              key: 'spend',
              header: 'Spend',
              numeric: true,
              render: (r) => <Money microUsd={r.microUsd} label={r.label} />
            },
            {
              key: 'share',
              header: 'Share',
              render: (r) => <ProgressBar label={`Share of spend: ${r.name}`} value={r.share} />
            }
          ]}
        />
      ) : (
        <EmptyState title="No project spend" headingLevel={3}>
          {reasonText('no_activity')}
        </EmptyState>
      )}
    </Panel>
  )
}
