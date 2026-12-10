import { NOT_AVAILABLE, formatPercent } from '../../lib/format'

const TEXT = 'min-w-[4ch] text-right text-sm tabular-nums'

export interface ProgressBarProps {
  /** Accessible name, for example "Share of spend: Cognivo". */
  label: string
  /** A fraction from 0 to 1. `null` means not available, never an empty bar. */
  value: number | null
}

/** A share in a table row, with the percentage written beside it. */
export function ProgressBar({ label, value }: ProgressBarProps): React.JSX.Element {
  if (value === null) {
    return <span className={`${TEXT} text-ink-muted`}>{NOT_AVAILABLE}</span>
  }
  const clamped = Math.min(1, Math.max(0, value))
  return (
    <span className="flex items-center gap-2">
      <span
        className="h-2 flex-1 overflow-hidden rounded-small bg-rule"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped * 100)}
      >
        <span
          className="block h-full bg-accent transition-[width] duration-(--duration-data)"
          style={{ width: `${clamped * 100}%` }}
        />
      </span>
      <span className={TEXT}>{formatPercent(clamped)}</span>
    </span>
  )
}
