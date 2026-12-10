import type { ReactNode } from 'react'
import { formatCount } from '../../lib/format'
import { Button } from './Button'

export interface SelectionBarProps {
  count: number
  /** Items on this page. */
  total: number
  onAll: (selected: boolean) => void
  onClear: () => void
  /** Shown while something is selected. */
  actions: ReactNode
}

/** Select all on this page, and what can be done with the selection. */
export function SelectionBar({
  count,
  total,
  onAll,
  onClear,
  actions
}: SelectionBarProps): React.JSX.Element {
  const all = count > 0 && count === total
  return (
    <div
      role="group"
      aria-label="Selection"
      className={`flex min-h-14 flex-wrap items-center gap-3 rounded-panel border px-4 py-2 ${
        count > 0 ? 'border-accent bg-accent-soft' : 'border-transparent'
      }`}
    >
      <label className="flex cursor-pointer items-center gap-3 text-sm">
        <input
          ref={(el) => {
            if (el) el.indeterminate = count > 0 && !all
          }}
          type="checkbox"
          className="size-4 cursor-pointer accent-accent"
          checked={all}
          onChange={(e) => onAll(e.target.checked)}
        />
        Select all on this page
      </label>
      <p className="m-0 flex-1 text-sm font-semibold" aria-live="polite">
        {count > 0 ? `${formatCount(count)} selected` : ''}
      </p>
      {count > 0 ? (
        <>
          <Button onClick={onClear}>Clear selection</Button>
          {actions}
        </>
      ) : null}
    </div>
  )
}
