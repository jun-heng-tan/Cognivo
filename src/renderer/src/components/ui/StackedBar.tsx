import { formatPercent } from '../../lib/format'
import { SERIES_BG, type Series } from './SeriesSwatch'

export interface StackedBarSegment {
  id: string
  label: string
  /** Magnitude; segments are drawn as a share of the total. */
  value: number
  series: Series
}

export interface StackedBarProps {
  /** Accessible name, for example "Spend by model". */
  label: string
  segments: readonly StackedBarSegment[]
}

/** Share of a whole. Pair it with a table or SeriesSwatch list that names each segment. */
export function StackedBar({ label, segments }: StackedBarProps): React.JSX.Element {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  const shares = segments.map((s) => (total > 0 ? Math.max(0, s.value) / total : 0))
  const summary =
    total > 0
      ? `${label}: ${segments.map((s, i) => `${s.label} ${formatPercent(shares[i])}`).join(', ')}`
      : `${label}: Not available`
  return (
    <div
      className="flex h-3.5 gap-0.5 overflow-hidden rounded-[7px] bg-rule"
      role="img"
      aria-label={summary}
    >
      {segments.map((s, i) => (
        <span
          key={s.id}
          className={`block h-full transition-[width] duration-(--duration-data) ${SERIES_BG[s.series]}`}
          style={{ width: `${shares[i] * 100}%` }}
        />
      ))}
    </div>
  )
}
