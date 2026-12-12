import type { DashboardData, DashboardModelRow } from '@shared/ipc-contract'
import { DataTable } from '@renderer/components/ui/DataTable'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Panel } from '@renderer/components/ui/Panel'
import { ProgressBar } from '@renderer/components/ui/ProgressBar'
import { SeriesSwatch, type Series } from '@renderer/components/ui/SeriesSwatch'
import { StackedBar } from '@renderer/components/ui/StackedBar'
import { formatCount, reasonText } from '@renderer/lib/format'
import { Money } from '@renderer/components/ui/Money'

/** The three costliest models get their own colour; the rest share the fourth. */
export function modelSeries(models: readonly DashboardModelRow[]): Map<string, Series> {
  const ranked = [...models]
    .filter((m) => m.microUsd !== null)
    .sort((a, b) => (b.microUsd ?? 0) - (a.microUsd ?? 0))
  const out = new Map<string, Series>()
  for (const m of models) {
    const i = ranked.indexOf(m)
    out.set(m.model, i >= 0 && i < 3 ? ((i + 1) as Series) : 4)
  }
  return out
}

export function SpendByModel({
  data,
  onOpenPricing
}: {
  data: DashboardData
  onOpenPricing?: () => void
}): React.JSX.Element {
  const models = data.byModel
  const series = modelSeries(models)
  const priced = models.filter((m) => m.microUsd !== null && m.microUsd > 0)
  const total = priced.reduce((a, m) => a + (m.microUsd ?? 0), 0)

  const segments = priced
    .filter((m) => series.get(m.model) !== 4)
    .map((m) => ({
      id: m.model,
      label: m.model,
      value: m.microUsd ?? 0,
      series: series.get(m.model) as Series
    }))
  const otherValue = priced
    .filter((m) => series.get(m.model) === 4)
    .reduce((a, m) => a + (m.microUsd ?? 0), 0)
  if (otherValue > 0)
    segments.push({ id: 'other', label: 'Other models', value: otherValue, series: 4 })

  return (
    <Panel title="Spend by model">
      {models.length === 0 ? (
        <EmptyState title="No model spend" headingLevel={3}>
          {reasonText('no_activity')}
        </EmptyState>
      ) : (
        <>
          {total > 0 ? <StackedBar label="Spend by model" segments={segments} /> : null}
          <DataTable
            caption="Spend by model"
            getRowKey={(r) => r.model}
            rows={models}
            columns={[
              {
                key: 'model',
                header: 'Model',
                render: (r) => (
                  <SeriesSwatch series={series.get(r.model) ?? 4}>
                    <b>{r.model}</b>
                  </SeriesSwatch>
                )
              },
              {
                key: 'spend',
                header: 'Spend',
                numeric: true,
                render: (r) => <Money microUsd={r.microUsd} label={r.label} reason={r.reason} />
              },
              {
                key: 'share',
                header: 'Share',
                render: (r) => (
                  <ProgressBar
                    label={`Share of spend: ${r.model}`}
                    value={r.microUsd === null || total === 0 ? null : r.microUsd / total}
                  />
                )
              },
              {
                key: 'sessions',
                header: 'Sessions',
                numeric: true,
                render: (r) => formatCount(r.sessions)
              },
              {
                key: 'avg',
                header: 'Avg per session',
                numeric: true,
                render: (r) => (
                  <Money microUsd={r.avgMicroUsdPerSession} label={r.label} reason={r.reason} />
                )
              }
            ]}
          />
          <p className="mt-3 mb-0 text-sm text-ink-muted">
            A session that used more than one model is counted under each of them, so these counts
            can add up to more than your total sessions. Spend is an estimate at API list prices
            from your token usage. Pro and Max subscribers do not pay these amounts.
          </p>
          {data.headline.spend.unpricedCount > 0 ? (
            <p className="mt-2 mb-0 text-sm text-ink-muted">
              Some usage is from models without a price and is not included. Set a price in{' '}
              {onOpenPricing ? (
                <button
                  type="button"
                  className="cursor-pointer p-0 text-accent-strong underline"
                  onClick={onOpenPricing}
                >
                  Pricing
                </button>
              ) : (
                'Pricing'
              )}
              .
            </p>
          ) : null}
          {data.headline.spend.incompleteCount > 0 ? (
            <p className="mt-2 mb-0 text-sm text-ink-muted">
              Some requests were missing token counts and are not included.
            </p>
          ) : null}
        </>
      )}
    </Panel>
  )
}
