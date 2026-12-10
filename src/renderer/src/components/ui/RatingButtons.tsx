export interface RatingButtonsProps {
  /** 1 to 5, or null for "Not rated" (never shown as 0). */
  value: number | null
  onChange: (value: number | null) => void
  label?: string
  describedBy?: string
}

const SCORES = [1, 2, 3, 4, 5] as const

/** Five numbered buttons, "1 = Poor" to "5 = Excellent". Pressing the chosen one again, or Clear, unrates. */
export function RatingButtons({
  value,
  onChange,
  label = 'Rating',
  describedBy
}: RatingButtonsProps): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      className="flex flex-wrap items-center gap-1.5"
    >
      <span className="text-xs text-ink-muted">1 = Poor</span>
      {SCORES.map((n) => {
        const on = value === n
        return (
          <button
            key={n}
            type="button"
            aria-pressed={on}
            aria-label={`${n} of 5`}
            className={`size-(--control-height) cursor-pointer rounded-control border font-semibold tabular-nums transition-[background-color] duration-(--duration-state) ${
              on
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-control-border bg-panel text-ink hover:bg-accent-soft'
            }`}
            onClick={() => onChange(on ? null : n)}
          >
            {n}
          </button>
        )
      })}
      <span className="text-xs text-ink-muted">5 = Excellent</span>
      {value !== null ? (
        <button
          type="button"
          className="cursor-pointer text-xs font-semibold text-accent-strong underline"
          onClick={() => onChange(null)}
        >
          Clear
        </button>
      ) : null}
    </div>
  )
}
