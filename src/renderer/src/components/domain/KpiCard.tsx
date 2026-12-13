import type { ReactNode } from 'react'
import { CertaintyMark } from './CertaintyMark'
import { Figure, type FigureProps } from './Figure'

export interface KpiCardProps extends Omit<FigureProps, 'markPlacement'> {
  label: string
  footnote?: string
}

/** One headline figure: muted label with its CertaintyMark at the top right, a 24 px value, a footnote. */
export function KpiCard({
  label,
  certainty,
  rule,
  footnote,
  ...figure
}: KpiCardProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1 rounded-panel border border-rule bg-panel p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs text-ink-muted">{label}</span>
        <CertaintyMark label={certainty} rule={rule} />
      </div>
      <Figure {...figure} certainty={certainty} markPlacement="none" />
      {footnote ? <p className="m-0 text-xs text-ink-muted">{footnote}</p> : null}
    </div>
  )
}

const GRID_COLUMNS = {
  4: 'narrow:@min-[700px]:grid-cols-4',
  5: 'narrow:@min-[900px]:grid-cols-5'
} as const

/**
 * The standard row of KpiCards: four-up by default, or five-up (a detail page's headline strip).
 * Two-up on narrow windows and in a column too narrow for the full row.
 */
export function KpiGrid({
  children,
  columns = 4
}: {
  children: ReactNode
  columns?: 4 | 5
}): React.JSX.Element {
  return (
    <div className="@container">
      <div className={`grid grid-cols-2 gap-4 ${GRID_COLUMNS[columns]}`}>{children}</div>
    </div>
  )
}
