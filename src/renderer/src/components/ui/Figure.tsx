import {
  formatDuration,
  formatPercent,
  formatRating,
  formatTokens,
  formatUsd
} from '../../lib/format'
import { CertaintyMark, type Certainty } from './CertaintyMark'

export interface FigureProps {
  label?: string
  /** Number to show. For `usd` it is integer micro-dollars; for `percent` a fraction; for `duration` milliseconds. `null` means not available, never 0. */
  value: number | null
  unit?: string
  /** `tokens` abbreviates (2.6M, 41k). `rating` is a mean rating with one decimal (pair it with unit "/ 5"). */
  format?: 'number' | 'usd' | 'percent' | 'tokens' | 'duration' | 'rating'
  certainty: Certainty
  rule?: string
  unavailableReason?: string
  /** `below` (default) puts the mark under the value; `none` leaves it to the caller, as in a KPI card. */
  markPlacement?: 'below' | 'none'
}

export function Figure({
  label,
  value,
  unit,
  format = 'number',
  certainty,
  rule,
  unavailableReason,
  markPlacement = 'below'
}: FigureProps): React.JSX.Element {
  const text =
    value === null
      ? null
      : format === 'usd'
        ? formatUsd(value)
        : format === 'percent'
          ? formatPercent(value)
          : format === 'tokens'
            ? formatTokens(value, true)
            : format === 'duration'
              ? formatDuration(value)
              : format === 'rating'
                ? formatRating(value)
                : new Intl.NumberFormat('en-US').format(value)
  return (
    <div className="flex flex-col items-start gap-1">
      {label ? <div className="text-xs text-ink-muted">{label}</div> : null}
      {text === null ? (
        <div>
          <span className="text-md font-semibold text-ink-muted">Not available</span>
          {unavailableReason ? (
            <p className="m-0 text-xs text-ink-muted">{unavailableReason}</p>
          ) : null}
        </div>
      ) : (
        <div className="text-kpi font-bold tabular-nums">
          {text}
          {unit ? <span className="text-sm font-normal text-ink-muted"> {unit}</span> : null}
        </div>
      )}
      {markPlacement === 'below' ? <CertaintyMark label={certainty} rule={rule} /> : null}
    </div>
  )
}
