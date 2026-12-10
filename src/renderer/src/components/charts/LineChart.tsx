import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { scaleLinear } from 'd3-scale'
import { line } from 'd3-shape'
import { DataTable } from '../ui/DataTable'

export interface LinePoint {
  x: Date | string
  y: number | null
}

export interface LineChartProps {
  points: readonly LinePoint[]
  yFormat: (y: number) => string
  xFormat: (x: Date | string) => string
  title: string
  description: string
}

const HEIGHT = 240
const MARGIN = { top: 12, right: 16, bottom: 28, left: 64 }
const FALLBACK_WIDTH = 640
const MAX_X_TICKS = 6

function useContainerWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(FALLBACK_WIDTH)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const w = el.getBoundingClientRect().width
      if (w > 0) setWidth(w)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

export function LineChart({
  points,
  yFormat,
  xFormat,
  title,
  description
}: LineChartProps): React.JSX.Element {
  const id = useId()
  const [ref, width] = useContainerWidth()
  const [active, setActive] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const pointRefs = useRef<(SVGCircleElement | null)[]>([])

  const innerW = Math.max(1, width - MARGIN.left - MARGIN.right)
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom
  const ys = points.flatMap((p) => (p.y === null ? [] : [p.y]))
  const lo = ys.length ? Math.min(...ys) : 0
  const hi = ys.length ? Math.max(...ys) : 1
  const yScale = scaleLinear()
    .domain(lo === hi ? [lo - 1, hi + 1] : [lo, hi])
    .nice()
    .range([innerH, 0])
  const n = points.length
  const xScale = scaleLinear()
    .domain([0, Math.max(1, n - 1)])
    .range([0, innerW])
  const px = (i: number): number => (n === 1 ? innerW / 2 : xScale(i))

  const path =
    line<LinePoint>()
      .defined((p) => p.y !== null)
      .x((_, i) => px(i))
      .y((p) => yScale(p.y as number))(points as LinePoint[]) ?? ''

  const yTicks = yScale.ticks(4)
  const step = Math.max(1, Math.ceil(n / MAX_X_TICKS))
  const xTicks = points.map((_, i) => i).filter((i) => i % step === 0)

  function focusPoint(i: number): void {
    setActive(i)
    pointRefs.current[i]?.focus()
  }

  function onKeyDown(event: KeyboardEvent, i: number): void {
    let next: number
    switch (event.key) {
      case 'ArrowRight':
        next = Math.min(n - 1, i + 1)
        break
      case 'ArrowLeft':
        next = Math.max(0, i - 1)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = n - 1
        break
      default:
        return
    }
    event.preventDefault()
    focusPoint(next)
  }

  const readout =
    active === null
      ? 'Use the arrow keys on a point to read exact values.'
      : `${xFormat(points[active].x)}: ${
          points[active].y === null ? 'Not available' : yFormat(points[active].y)
        }`

  const hasData = ys.length > 0

  return (
    <figure
      className="m-0 flex flex-col gap-2"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
    >
      <figcaption>
        <span id={`${id}-t`} className="block font-semibold">
          {title}
        </span>
        <span id={`${id}-d`} className="block text-sm text-ink-muted">
          {description}
        </span>
      </figcaption>
      <button
        type="button"
        className="min-h-(--control-height) cursor-pointer self-start rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
        aria-pressed={asTable}
        onClick={() => setAsTable((v) => !v)}
      >
        {asTable ? 'View as chart' : 'View as table'}
      </button>
      {asTable ? (
        <DataTable
          caption={`${title} as a table`}
          getRowKey={(r) => r.key}
          columns={[
            { key: 'x', header: 'Date', render: (r) => r.x },
            { key: 'y', header: 'Value', numeric: true, render: (r) => r.y }
          ]}
          rows={points.map((p, i) => ({
            key: String(i),
            x: xFormat(p.x),
            y: p.y === null ? 'Not available' : yFormat(p.y)
          }))}
        />
      ) : (
        <div ref={ref} className="w-full">
          <svg
            width={width}
            height={HEIGHT}
            role="group"
            aria-label={title}
            className="block max-w-full overflow-visible"
          >
            <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
              {yTicks.map((t) => (
                <g key={t} transform={`translate(0,${yScale(t)})`}>
                  <line x2={innerW} className="stroke-rule stroke-1" />
                  <text x={-8} dy="0.32em" textAnchor="end" className="fill-ink-muted text-xs">
                    {yFormat(t)}
                  </text>
                </g>
              ))}
              {xTicks.map((i) => (
                <text
                  key={i}
                  x={px(i)}
                  y={innerH + 18}
                  textAnchor="middle"
                  className="fill-ink-muted text-xs"
                >
                  {xFormat(points[i].x)}
                </text>
              ))}
              {hasData ? (
                <path
                  d={path}
                  className="animate-reveal fill-none stroke-series-1 stroke-2 [stroke-linejoin:round] motion-reduce:animate-none"
                />
              ) : null}
              {points.map((p, i) => (
                <circle
                  key={i}
                  ref={(el) => {
                    pointRefs.current[i] = el
                  }}
                  cx={px(i)}
                  cy={p.y === null ? innerH : yScale(p.y)}
                  r={active === i ? 6 : 4}
                  tabIndex={i === (active ?? 0) ? 0 : -1}
                  className={
                    p.y === null
                      ? 'cursor-pointer fill-panel stroke-ink-muted stroke-2 [stroke-dasharray:2_2]'
                      : 'cursor-pointer fill-series-1 stroke-panel stroke-2'
                  }
                  role="img"
                  aria-label={`${xFormat(p.x)}: ${p.y === null ? 'Not available' : yFormat(p.y)}`}
                  onFocus={() => setActive(i)}
                  onMouseEnter={() => setActive(i)}
                  onKeyDown={(e) => onKeyDown(e, i)}
                />
              ))}
            </g>
          </svg>
          <p className="mt-2 mb-0 min-h-[1.5em] text-sm text-ink-muted" aria-live="polite">
            {readout}
          </p>
        </div>
      )}
    </figure>
  )
}
