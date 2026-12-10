import { IconButton } from '../../../../components/ui/IconButton'

const HINT = 'Find needs message text, which is unavailable.'

const Arrow = ({ up }: { up?: boolean }): React.JSX.Element => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <path
      d={up ? 'M4 10 8 6l4 4' : 'M4 6l4 4 4-4'}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export interface FindProps {
  query: string
  onQuery: (query: string) => void
  /** The current match (0-based) and how many turns match; `status` is the words shown to screen readers. */
  status: string
  matches: number
  onStep: (by: 1 | -1) => void
  /** Without Claude's file there is no text to search. */
  disabled: boolean
}

/** The Find box of the Turns view (spec §7.3): Enter or ↓ for the next turn, Shift+Enter or ↑ for the previous. */
export function Find({
  query,
  onQuery,
  status,
  matches,
  onStep,
  disabled
}: FindProps): React.JSX.Element {
  return (
    <div role="search" className="flex flex-wrap items-center gap-1.5">
      <input
        type="search"
        aria-label="Find in this session"
        placeholder="Find in this session"
        value={query}
        disabled={disabled}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onStep(e.shiftKey ? -1 : 1)
          else if (e.key === 'ArrowDown') onStep(1)
          else if (e.key === 'ArrowUp') onStep(-1)
          else if (e.key === 'Escape') onQuery('')
          else return
          e.preventDefault()
        }}
        className="h-(--control-height) w-60 rounded-control border border-control-border bg-panel px-2.5 text-sm text-ink disabled:opacity-50"
      />
      <IconButton
        label="Previous match"
        disabled={disabled || matches === 0}
        onClick={() => onStep(-1)}
      >
        <Arrow up />
      </IconButton>
      <IconButton label="Next match" disabled={disabled || matches === 0} onClick={() => onStep(1)}>
        <Arrow />
      </IconButton>
      <span aria-live="polite" className="min-w-24 text-sm text-ink-muted tabular-nums">
        {disabled ? HINT : status}
      </span>
    </div>
  )
}
