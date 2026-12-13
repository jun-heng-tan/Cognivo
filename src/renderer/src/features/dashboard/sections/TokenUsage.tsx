import type { DashboardData, DashboardTokenSlice } from '@shared/ipc-contract'
import { CertaintyMark } from '@renderer/components/domain/CertaintyMark'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Panel } from '@renderer/components/ui/Panel'
import { SeriesSwatch, type Series } from '@renderer/components/ui/SeriesSwatch'
import { StackedBar } from '@renderer/components/ui/StackedBar'
import { TokenTile } from '@renderer/components/domain/TokenTile'
import { NOT_AVAILABLE, formatPercent, formatTokens } from '@renderer/lib/format'
import { modelSeries } from '@renderer/components/charts/modelSeries'

type Kind = DashboardTokenSlice['kind']

const KINDS: readonly { kind: Kind; label: string; series: Series; blurb: string }[] = [
  { kind: 'input', label: 'Input', series: 1, blurb: 'New tokens sent to the model' },
  { kind: 'output', label: 'Output', series: 2, blurb: 'Tokens the model wrote' },
  { kind: 'cache_read', label: 'Cache reads', series: 3, blurb: 'Reused from cache' },
  { kind: 'cache_creation', label: 'Cache writes', series: 4, blurb: 'Stored for reuse' }
]

function Tokens({ n }: { n: number | null }): React.JSX.Element {
  return n === null ? (
    <span>{NOT_AVAILABLE}</span>
  ) : (
    <span title={String(n)}>{formatTokens(n, true)}</span>
  )
}

function cacheNote(slices: readonly DashboardTokenSlice[]): string | null {
  const tokenTotal = slices.reduce((a, s) => a + (s.tokens ?? 0), 0)
  const read = slices.find((s) => s.kind === 'cache_read')
  if (!read || read.tokens === null || tokenTotal === 0) return null
  const share = read.tokens / tokenTotal
  if (share <= 0.5) return null
  return `Cache reads are ${formatPercent(share)} of your tokens. Reusing context from cache is far cheaper per token than fresh input.`
}

export function TokenUsage({ data }: { data: DashboardData }): React.JSX.Element {
  const slice = (k: Kind): DashboardTokenSlice | undefined =>
    data.tokenMix.find((s) => s.kind === k)
  const tokenSegments = KINDS.flatMap((k) => {
    const s = slice(k.kind)
    return s && s.tokens !== null && s.tokens > 0
      ? [{ id: k.kind, label: k.label, value: s.tokens, series: k.series }]
      : []
  })
  const series = modelSeries(data.byModel)
  const note = cacheNote(data.tokenMix)

  return (
    <Panel
      title="Token usage"
      aside={
        <CertaintyMark
          label="measured"
          rule="Token counts as recorded in your Claude Code history."
        />
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-4 gap-3 max-[901px]:grid-cols-2">
          {KINDS.map((k) => {
            const s = slice(k.kind)
            return (
              <TokenTile
                key={k.kind}
                series={k.series}
                label={k.label}
                value={s?.tokens ?? null}
                certainty={s?.label ?? 'measured'}
                unavailableReason="There was no activity in this range."
                caption={k.blurb}
              />
            )
          })}
        </div>

        <div>
          <p className="mb-2 text-sm text-ink-muted">Share of tokens by type</p>
          {tokenSegments.length > 0 ? (
            <StackedBar label="Tokens by type" segments={tokenSegments} />
          ) : (
            <p className="mt-3 mb-0 text-sm text-ink-muted">
              Not available. There was no token activity in this range.
            </p>
          )}
        </div>

        {data.byModel.length > 0 ? (
          <DataTable
            caption="Tokens by model"
            getRowKey={(r) => r.model}
            rows={data.byModel}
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
                key: 'input',
                header: 'Input',
                numeric: true,
                render: (r) => <Tokens n={r.tokens.input} />
              },
              {
                key: 'output',
                header: 'Output',
                numeric: true,
                render: (r) => <Tokens n={r.tokens.output} />
              },
              {
                key: 'read',
                header: 'Cache reads',
                numeric: true,
                render: (r) => <Tokens n={r.tokens.cache_read} />
              },
              {
                key: 'write',
                header: 'Cache writes',
                numeric: true,
                render: (r) => <Tokens n={r.tokens.cache_creation} />
              }
            ]}
          />
        ) : null}

        {note ? (
          <p className="mt-3 mb-0 text-sm text-ink-muted">
            <b>{note}</b>
          </p>
        ) : null}
      </div>
    </Panel>
  )
}
