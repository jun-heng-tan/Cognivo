import type { ProjectDetail, ProjectHeadline, ProjectModelRow } from '@shared/ipc-contract'
import { modelSeries } from '@renderer/components/charts/modelSeries'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Figure } from '@renderer/components/domain/Figure'
import { Money } from '@renderer/components/domain/Money'
import { Panel } from '@renderer/components/ui/Panel'
import { ProgressBar } from '@renderer/components/ui/ProgressBar'
import { SeriesSwatch } from '@renderer/components/ui/SeriesSwatch'
import { StatRow } from '@renderer/components/ui/StatRow'
import { formatCount, formatPercent, formatTokens, reasonText } from '@renderer/lib/format'
import { CostCell, Dash } from '../cells'
import { isPartial } from '../rows'
import { CostOverTime, modelName } from './CostOverTime'

const MISSING_TOKENS = reasonText('incomplete') ?? 'Missing token counts'

function ByModel({ rows }: { rows: readonly ProjectModelRow[] }): React.JSX.Element {
  const series = modelSeries(rows.map((m) => ({ model: m.model, microUsd: m.cost.microUsd })))
  return (
    <Panel title="Cost by model">
      <DataTable
        caption="Cost by model in this period"
        getRowKey={(r) => r.model}
        rows={rows}
        columns={[
          {
            key: 'model',
            header: 'Model',
            render: (r) => (
              <SeriesSwatch series={series.get(r.model) ?? 4}>
                <b>{modelName(r.model)}</b>
              </SeriesSwatch>
            )
          },
          { key: 'cost', header: 'Cost', numeric: true, render: (r) => <CostCell cost={r.cost} /> },
          {
            key: 'share',
            header: 'Share',
            render: (r) => (
              <ProgressBar label={`Share of cost: ${modelName(r.model)}`} value={r.share} />
            )
          },
          {
            key: 'tokens',
            header: 'Tokens',
            numeric: true,
            render: (r) =>
              r.tokens.total === null ? (
                <Dash why={MISSING_TOKENS} />
              ) : (
                <span title={formatTokens(r.tokens.total)}>
                  {formatTokens(r.tokens.total, true)}
                </span>
              )
          },
          {
            key: 'hit',
            header: 'Cache hit',
            numeric: true,
            render: (r) =>
              r.cacheHitRate === null ? (
                <Dash why={MISSING_TOKENS} />
              ) : (
                formatPercent(r.cacheHitRate)
              )
          },
          {
            key: 'perM',
            header: 'Cost per million tokens',
            numeric: true,
            render: (r) =>
              r.microUsdPerMTokens === null ? (
                <Dash why="Not available" />
              ) : (
                <Money microUsd={r.microUsdPerMTokens} label={r.cost.label} />
              )
          }
        ]}
      />
      <p className="mt-3 mb-0 text-sm text-ink-muted">
        Cache hit is cache read ÷ (input + cache read + cache write). Cost per million tokens is the
        model&apos;s cost ÷ its tokens.
      </p>
    </Panel>
  )
}

const sessionsText = (n: number): string => `${formatCount(n)} ${n === 1 ? 'session' : 'sessions'}`

function Efficiency({ h }: { h: ProjectHeadline }): React.JSX.Element {
  const err = h.errorRate
  return (
    <Panel title="Efficiency">
      <StatRow label="Efficiency">
        <Figure
          label="Avg cost per session"
          value={h.avgCostPerSession}
          format="usd"
          certainty={h.cost.label}
          rule={`Cost ÷ sessions in this period.${isPartial(h.cost) ? ' Partial, like the cost.' : ''}`}
          unavailableReason={reasonText(h.cost.reason)}
        />
        <Figure
          label="Error rate"
          value={err.value}
          format="percent"
          certainty="measured"
          rule={`${formatCount(err.errored)} of ${formatCount(err.toolCalls)} tool calls with a known outcome failed in this period.`}
          unavailableReason={reasonText(err.reason ?? 'no_tool_calls')}
        />
        <Figure
          label="Cost per active hour"
          value={h.costPerActiveHour.microUsd}
          format="usd"
          certainty="estimated"
          rule={`Whole-session cost ÷ measured API time, over the ${sessionsText(h.costPerActiveHour.sessions)} started in this period that have both.`}
          unavailableReason="No session in this period has a measured time"
        />
        <Figure
          label="Cost per 100 lines changed"
          value={h.costPer100Lines.microUsd}
          format="usd"
          certainty="estimated"
          rule={`Whole-session cost ÷ lines added and removed, over the ${sessionsText(h.costPer100Lines.sessions)} started in this period that have both. A rough signal, not a score: AI can inflate line counts.`}
          unavailableReason="No session in this period has line counts"
        />
        <Figure
          label="Active days"
          value={h.activeDays}
          certainty="measured"
          rule="Days with usage in this period, in your time zone."
        />
      </StatRow>
    </Panel>
  )
}

/** Cost per day by model, cost by model, and the efficiency figures. */
export function OverviewTab({ data }: { data: ProjectDetail }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <CostOverTime data={data} />
      <ByModel rows={data.byModel} />
      {data.headline ? <Efficiency h={data.headline} /> : null}
    </div>
  )
}
