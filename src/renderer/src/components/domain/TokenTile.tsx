import { Figure, type FigureProps } from './Figure'
import { SeriesSwatch, type Series } from '../ui/SeriesSwatch'

const TOP = {
  1: 'border-t-series-1',
  2: 'border-t-series-2',
  3: 'border-t-series-3',
  4: 'border-t-series-4'
} as const

export interface TokenTileProps extends Omit<FigureProps, 'label' | 'markPlacement'> {
  series: Series
  /** The token type, for example "Cache read". */
  label: string
  /** For example its estimated cost. */
  caption?: string
}

/** One token type: series swatch and name, the count with its certainty, and a caption. */
export function TokenTile({
  series,
  label,
  caption,
  ...figure
}: TokenTileProps): React.JSX.Element {
  return (
    <div
      className={`flex flex-col gap-1 rounded-panel border border-t-3 border-rule bg-panel p-3 ${TOP[series]}`}
    >
      <span className="text-xs font-semibold text-ink-muted">
        <SeriesSwatch series={series}>{label}</SeriesSwatch>
      </span>
      <Figure {...figure} />
      {caption ? <p className="m-0 text-xs text-ink-muted">{caption}</p> : null}
    </div>
  )
}
