import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { NOT_AVAILABLE } from '../../lib/format'
import { DataTable } from '../ui/DataTable'
import { SERIES_BG, SeriesSwatch, type Series } from '../ui/SeriesSwatch'

const HATCH =
  'h-full rounded-t-[3px] border border-b-0 border-dashed border-ink-muted bg-[repeating-linear-gradient(45deg,var(--color-rule),var(--color-rule)_3px,transparent_3px,transparent_6px)]'
const SEGMENT = 'w-full flex-none transition-[height] duration-(--duration-data)'

export interface StackedSeries {
  key: string
  /** The series name, shown in the legend, the tooltip and the table. */
  label: string
  series: Series
}

export interface StackedBucket {
  key: string
  /** Axis, tooltip and table label, already formatted (for example a date). */
  label: string
  /** `null` means no data in the bucket: drawn as a dashed hatched bar, never zero. */
  total: number | null
  /** One value per series, in series order. `null` or 0 draws no segment. */
  values: readonly (number | null)[]
}

export interface StackedBarChartProps {
  /** Names the chart, for example "Cost per day". */
  title: string
  /** At most four (series colours 1 to 4). */
  series: readonly StackedSeries[]
  buckets: readonly StackedBucket[]
  /** Formats a value for the tooltip, the labels and the table. */
  format: (value: number) => string
  /** Replaces the generated text summary. */
  summary?: string
}

function describe(
  title: string,
  buckets: readonly StackedBucket[],
  format: (v: number) => string
): string {
  const known = buckets.filter((b): b is StackedBucket & { total: number } => b.total !== null)
  if (known.length === 0) return `${title}: no data for any of ${buckets.length} periods.`
  const missing = buckets.length - known.length
  const top = known.reduce((a, b) => (b.total > a.total ? b : a))
  const gap = missing > 0 ? ` ${missing} with no data.` : ''
  return `${title}: ${buckets.length} bars.${gap} Highest: ${top.label}, ${format(top.total)}.`
}

/** The series of a bucket that have a value, for the tooltip and the accessible name. */
function parts(
  bucket: StackedBucket,
  series: readonly StackedSeries[]
): { s: StackedSeries; value: number }[] {
  return series.flatMap((s, i) => {
    const v = bucket.values[i]
    return v === null || v === undefined || v <= 0 ? [] : [{ s, value: v }]
  })
}

function bucketText(
  b: StackedBucket,
  series: readonly StackedSeries[],
  format: (v: number) => string
): string {
  if (b.total === null) return `${b.label}: ${NOT_AVAILABLE}`
  const split = parts(b, series).map((p) => `${p.s.label}: ${format(p.value)}`)
  return `${b.label}: ${format(b.total)}${split.length ? `. ${split.join('; ')}.` : ''}`
}

/**
 * Bars stacked by series (cost per day by model). Each bar is one Tab stop away (roving tabindex,
 * arrow keys, Home, End) and shows its split on hover and focus. A legend names the series and a
 * table view carries every value, so neither colour nor hover is the only way to read it.
 */
export function StackedBarChart({
  title,
  series,
  buckets,
  format,
  summary
}: StackedBarChartProps): React.JSX.Element {
  const id = useId()
  const [active, setActive] = useState<number | null>(null)
  const [focusIndex, setFocusIndex] = useState(0)
  const [asTable, setAsTable] = useState(false)
  const refs = useRef<(HTMLDivElement | null)[]>([])
  const n = buckets.length
  const max = Math.max(0, ...buckets.map((b) => b.total ?? 0))
  const axis = [buckets[0], buckets[Math.floor((n - 1) / 2)], buckets[n - 1]].filter(
    (b, i, all): b is StackedBucket => b !== undefined && all.indexOf(b) === i
  )

  function move(i: number): void {
    setFocusIndex(i)
    setActive(i)
    refs.current[i]?.focus()
  }

  function onKeyDown(event: KeyboardEvent, i: number): void {
    const next =
      event.key === 'ArrowRight'
        ? Math.min(n - 1, i + 1)
        : event.key === 'ArrowLeft'
          ? Math.max(0, i - 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? n - 1
              : null
    if (next === null) return
    event.preventDefault()
    move(next)
  }

  return (
    <figure
      className="m-0 flex flex-col gap-2"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
    >
      <figcaption className="sr-only">
        <span id={`${id}-t`}>{title}</span>
        <span id={`${id}-d`}>{summary ?? describe(title, buckets, format)}</span>
      </figcaption>
      {asTable ? (
        <DataTable
          caption={`${title} as a table`}
          getRowKey={(r) => r.key}
          columns={[
            { key: 'label', header: 'Period', render: (r) => r.label },
            {
              key: 'total',
              header: 'Total',
              numeric: true,
              render: (r) => (r.total === null ? NOT_AVAILABLE : format(r.total))
            },
            ...series.map((s, i) => ({
              key: `s:${s.key}`,
              header: s.label,
              numeric: true,
              render: (r: StackedBucket) => {
                const v = r.values[i]
                return v === null || v === undefined ? NOT_AVAILABLE : format(v)
              }
            }))
          ]}
          rows={buckets}
        />
      ) : (
        <div className="flex flex-col gap-1">
          <div
            className="flex h-[120px] items-end gap-[3px] border-b border-rule pt-1.5"
            onMouseLeave={() => setActive(null)}
          >
            {buckets.map((b, i) => {
              const segs = parts(b, series)
              const on = active === i
              return (
                <div
                  key={b.key}
                  ref={(el) => {
                    refs.current[i] = el
                  }}
                  role="img"
                  aria-label={bucketText(b, series, format)}
                  tabIndex={i === focusIndex ? 0 : -1}
                  data-bucket={b.key}
                  className={`relative flex h-full min-w-0 flex-1 cursor-default flex-col-reverse gap-0.5 rounded-t-[3px] ${on ? 'bg-accent-soft' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => {
                    setFocusIndex(i)
                    setActive(i)
                  }}
                  onBlur={() => setActive(null)}
                  onKeyDown={(e) => onKeyDown(e, i)}
                >
                  {b.total === null ? (
                    <i className={HATCH} data-missing="true" />
                  ) : (
                    segs.map((p, k) => (
                      <i
                        key={p.s.key}
                        data-series={p.s.key}
                        className={`${SEGMENT} ${SERIES_BG[p.s.series]} ${k === segs.length - 1 ? 'rounded-t-[3px]' : ''}`}
                        style={{ height: `${max > 0 ? (p.value / max) * 100 : 0}%` }}
                      />
                    ))
                  )}
                  {on ? (
                    <div
                      aria-hidden="true"
                      data-testid="stacked-tooltip"
                      className={`pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-xs rounded-panel border border-rule bg-tooltip/85 px-2 py-1 text-left text-xs text-tooltip-ink shadow-overlay ${i < n / 2 ? 'left-0' : 'right-0'}`}
                    >
                      <div>
                        <b>{b.total === null ? NOT_AVAILABLE : format(b.total)}</b> · {b.label}
                      </div>
                      {segs.map((p) => (
                        <div key={p.s.key} className="flex items-center gap-1.5">
                          <span className={`h-0.5 w-3 flex-none ${SERIES_BG[p.s.series]}`} />
                          <b>{format(p.value)}</b>
                          <span>{p.s.label}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
          <div className="flex justify-between text-2xs text-ink-muted" aria-hidden="true">
            {axis.map((b) => (
              <span key={b.key}>{b.label}</span>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {series.length >= 2 ? (
          <ul aria-label="Legend" className="m-0 flex list-none flex-wrap gap-4 p-0 text-xs">
            {series.map((s) => (
              <li key={s.key}>
                <SeriesSwatch series={s.series}>{s.label}</SeriesSwatch>
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="min-h-(--control-height) cursor-pointer rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
        >
          {asTable ? 'View as chart' : 'View as table'}
        </button>
      </div>
    </figure>
  )
}
