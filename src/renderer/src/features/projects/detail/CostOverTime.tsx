import type { DashboardRangeInfo, ProjectDetail } from '@shared/ipc-contract'
import { OTHER_MODELS, modelSeries } from '@renderer/components/charts/modelSeries'
import {
  StackedBarChart,
  type StackedBucket,
  type StackedSeries
} from '@renderer/components/charts/StackedBarChart'
import { CertaintyMark } from '@renderer/components/domain/CertaintyMark'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Panel } from '@renderer/components/ui/Panel'
import { formatBucket, formatUsd } from '@renderer/lib/format'

const UNIT = { hour: 'hour', day: 'day', week: 'week' } as const

const OTHER_KEY = '\u0000other'

/** A model's display name: "Unknown model" for main's 'unknown'. */
export function modelName(model: string): string {
  return model === 'unknown' ? 'Unknown model' : model
}

/**
 * The chart's series and buckets from main's figures: the three costliest models keep their own
 * colour, the rest fold into "Other models" (the same fold as Spend by model on the Overview).
 */
export function costChart(
  detail: Pick<ProjectDetail, 'costSeries' | 'byModel'>,
  granularity: DashboardRangeInfo['granularity']
): { series: StackedSeries[]; buckets: StackedBucket[] } {
  const colours = modelSeries(
    detail.byModel.map((m) => ({ model: m.model, microUsd: m.cost.microUsd }))
  )
  const models = detail.costSeries.models
  const own = models
    .map((model, index) => ({ model, index, series: colours.get(model) ?? 4 }))
    .filter((m) => m.series !== 4)
    .sort((a, b) => a.series - b.series)
  const rest = models.map((_, i) => i).filter((i) => !own.some((m) => m.index === i))
  const series: StackedSeries[] = own.map((m) => ({
    key: m.model,
    label: modelName(m.model),
    series: m.series
  }))
  if (rest.length > 0) series.push({ key: OTHER_KEY, label: OTHER_MODELS, series: 4 })
  const buckets = detail.costSeries.buckets.map((b) => {
    const values = own.map((m) => b.byModel[m.index] ?? null)
    if (rest.length > 0) {
      const known = rest.flatMap((i) => {
        const v = b.byModel[i]
        return v === null || v === undefined ? [] : [v]
      })
      values.push(known.length ? known.reduce((a, v) => a + v, 0) : null)
    }
    return {
      key: b.bucketStart,
      label: formatBucket(b.bucketStart, granularity),
      total: b.microUsd,
      values
    }
  })
  return { series, buckets }
}

/** Cost per day (hour, week), stacked by model, with the split in each bar's tooltip. */
export function CostOverTime({ data }: { data: ProjectDetail }): React.JSX.Element {
  const g = data.range.granularity
  const unit = UNIT[g]
  const title = `Cost per ${unit}`
  const { series, buckets } = costChart(data, g)
  const hasData = buckets.some((b) => b.total !== null)
  return (
    <Panel
      title={title}
      aside={
        <CertaintyMark
          label="estimated"
          rule="Estimated from token usage at API list prices, summed per period. A dashed bar means no priced usage in that period."
        />
      }
    >
      {hasData ? (
        <>
          <p className="mt-0 mb-2 text-sm text-ink-muted">
            Dashed bars mean no priced usage in that {unit}. Hover or focus a bar for the split by
            model.
          </p>
          <StackedBarChart title={title} series={series} buckets={buckets} format={formatUsd} />
        </>
      ) : (
        <EmptyState title="No cost to chart" headingLevel={3}>
          Cost is not available for any {unit} in this period.
        </EmptyState>
      )}
    </Panel>
  )
}
