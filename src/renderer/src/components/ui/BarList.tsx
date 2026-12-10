export interface BarListItem {
  id: string
  label: string
  /** Magnitude used for bar length only. */
  value: number
  /** Already-formatted text shown and read out. */
  valueText: string
}

export interface BarListProps {
  items: readonly BarListItem[]
  label: string
}

export function BarList({ items, label }: BarListProps): React.JSX.Element {
  const max = Math.max(0, ...items.map((i) => i.value))
  return (
    <ol className="m-0 list-none p-0" aria-label={label}>
      {items.map((item, index) => {
        const pct = max > 0 ? Math.max(0, (item.value / max) * 100) : 0
        return (
          <li
            key={item.id}
            className="grid min-h-(--row-height) grid-cols-[2ch_minmax(8ch,14rem)_1fr_max-content] items-center gap-3"
          >
            <span className="text-right text-ink-muted">{index + 1}.</span>
            <span className="truncate">{item.label}</span>
            <span className="block h-2 overflow-hidden rounded-small bg-rule" aria-hidden="true">
              <span
                className="block h-full bg-accent transition-[width] duration-(--duration-data)"
                style={{ width: `${pct}%` }}
              />
            </span>
            <span className="text-right font-semibold tabular-nums">{item.valueText}</span>
          </li>
        )
      })}
    </ol>
  )
}
