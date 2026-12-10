const BAR = 'min-h-0.5 flex-1 rounded-t-[3px] transition-[height] duration-(--duration-data)'

export interface BarChartBar {
  key: string
  /** Axis and tooltip label, already formatted (for example a date). */
  label: string
  /** `null` means no data was imported: drawn as a dashed hatched bar, never zero. */
  value: number | null
  /** Already-formatted value for the tooltip and the summary. */
  valueText?: string
}

export interface BarChartProps {
  /** Names the chart, for example "Spend per day". */
  title: string
  bars: readonly BarChartBar[]
  /** Replaces the generated text summary. */
  summary?: string
}

function describe(title: string, bars: readonly BarChartBar[]): string {
  const known = bars.filter((b): b is BarChartBar & { value: number } => b.value !== null)
  const missing = bars.length - known.length
  if (known.length === 0) return `${title}: no data for any of ${bars.length} days.`
  const top = known.reduce((a, b) => (b.value > a.value ? b : a))
  const gap = missing > 0 ? ` ${missing} with no data.` : ''
  return `${title}: ${bars.length} bars.${gap} Highest: ${top.label}${top.valueText ? `, ${top.valueText}` : ''}.`
}

/** A bar series. The first, middle and last labels are shown on the axis. */
export function BarChart({ title, bars, summary }: BarChartProps): React.JSX.Element {
  const max = Math.max(0, ...bars.map((b) => b.value ?? 0))
  const axis = [bars[0], bars[Math.floor((bars.length - 1) / 2)], bars[bars.length - 1]].filter(
    (b, i, all): b is BarChartBar => b !== undefined && all.indexOf(b) === i
  )
  return (
    <div className="flex flex-col gap-1" role="img" aria-label={summary ?? describe(title, bars)}>
      <div
        className="flex h-[120px] items-end gap-[3px] border-b border-rule pt-1.5"
        aria-hidden="true"
      >
        {bars.map((b) =>
          b.value === null ? (
            <i
              key={b.key}
              className={`${BAR} h-full border border-b-0 border-dashed border-ink-muted bg-[repeating-linear-gradient(45deg,var(--color-rule),var(--color-rule)_3px,transparent_3px,transparent_6px)]`}
              title={`${b.label}: Not available`}
            />
          ) : (
            <i
              key={b.key}
              className={`${BAR} bg-accent opacity-85`}
              style={{ height: `${max > 0 ? (b.value / max) * 100 : 0}%` }}
              title={b.valueText ? `${b.label}: ${b.valueText}` : b.label}
            />
          )
        )}
      </div>
      <div className="flex justify-between text-2xs text-ink-muted" aria-hidden="true">
        {axis.map((b) => (
          <span key={b.key}>{b.label}</span>
        ))}
      </div>
    </div>
  )
}
