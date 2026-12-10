import type { DashboardData } from '../../../../../shared/ipc-contract'
import { BarChart } from '../../../components/charts/BarChart'
import { CertaintyMark } from '../../../components/ui/CertaintyMark'
import { EmptyState } from '../../../components/ui/EmptyState'
import { Panel } from '../../../components/ui/Panel'
import { formatBucket, formatUsd } from '../../../lib/format'

const UNIT = { hour: 'hour', day: 'day', week: 'week' } as const

export function SpendPerDay({ data }: { data: DashboardData }): React.JSX.Element {
  const g = data.range.granularity
  const unit = UNIT[g]
  const hasData = data.points.some((p) => p.microUsd !== null)
  return (
    <Panel
      title={`Spend per ${unit}`}
      aside={
        <CertaintyMark
          label={data.pointsLabel}
          rule="Estimated from token usage at API list prices, summed per period. A dashed bar means no priced usage in that period."
        />
      }
    >
      {hasData ? (
        <>
          <p className="mb-2 text-sm text-ink-muted">
            Dashed bars mean no priced usage in that {unit}.
          </p>
          <BarChart
            title={`Spend per ${unit}`}
            bars={data.points.map((p) => ({
              key: p.bucketStart,
              label: formatBucket(p.bucketStart, g),
              value: p.microUsd,
              valueText: p.microUsd === null ? undefined : formatUsd(p.microUsd)
            }))}
          />
        </>
      ) : (
        <EmptyState title="No spend to chart" headingLevel={3}>
          Cost is not available for any {unit} in this range.
        </EmptyState>
      )}
    </Panel>
  )
}
