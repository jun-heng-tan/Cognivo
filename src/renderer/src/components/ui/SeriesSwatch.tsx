import type { ReactNode } from 'react'

export type Series = 1 | 2 | 3 | 4

/** Background colour per series. Full class names so Tailwind can see them. */
export const SERIES_BG = {
  1: 'bg-series-1',
  2: 'bg-series-2',
  3: 'bg-series-3',
  4: 'bg-series-4'
} as const

export interface SeriesSwatchProps {
  series: Series
  /** The series name. Colour is never the only signal, so a name is required. */
  children: ReactNode
}

export function SeriesSwatch({ series, children }: SeriesSwatchProps): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={`size-2.5 flex-none rounded-[3px] ${SERIES_BG[series]}`}
        aria-hidden="true"
      />
      {children}
    </span>
  )
}
