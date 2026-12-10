import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref
} from 'react'

/** What a parent can ask of the list. */
export interface VirtualListHandle {
  /** Scrolls the row with this key to the top of the view; false when no row has it. */
  scrollToKey: (key: string) => boolean
}

export interface VirtualListProps<T> {
  items: readonly T[]
  itemKey: (item: T) => string
  renderItem: (item: T, index: number) => ReactNode
  /** Height used for a row until it is measured. */
  estimateHeight: number
  /** Set when every row has the same height; rows are then not measured. */
  itemHeight?: number
  /** Rows drawn above and below the visible ones. */
  overscan?: number
  /** Sets the scroll area's height, for example `h-[420px]`. It needs a fixed or max height to scroll. */
  className?: string
  /** Accessible name of the scroll area. */
  label: string
  /** Roles of the scroll area and of each row. Defaults to a list. */
  role?: string
  itemRole?: string
  /** Called when the view comes within `nearEndPx` of the last row, for progressive loading. Not called while the area has no height. */
  onNearEnd?: () => void
  nearEndPx?: number
  /** Drawn after the last row inside the scroll area, for example a "Load more" button. */
  footer?: ReactNode
  ref?: Ref<VirtualListHandle>
}

/** First index whose row ends after `y`. `offsets[i]` is where row i starts. */
function firstAfter(offsets: readonly number[], y: number): number {
  let lo = 0
  let hi = offsets.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (offsets[mid + 1] <= y) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * A scroll area that draws only the rows in view. Fixed height rows need `itemHeight`; otherwise each drawn row is
 * measured. When the area has no height (jsdom, or a collapsed parent) every row is drawn.
 */
export function VirtualList<T>({
  items,
  itemKey,
  renderItem,
  estimateHeight,
  itemHeight,
  overscan = 6,
  className = '',
  label,
  role = 'list',
  itemRole = 'listitem',
  onNearEnd,
  nearEndPx = 300,
  footer,
  ref
}: VirtualListProps<T>): React.JSX.Element {
  const area = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(0)
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map())
  const observer = useRef<ResizeObserver | null>(null)

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const read = (): void => setViewport(el.clientHeight)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (itemHeight !== undefined || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      setHeights((prev) => {
        let next: Map<string, number> | null = null
        for (const e of entries) {
          const key = (e.target as HTMLElement).dataset.key
          const h = Math.round(e.target.getBoundingClientRect().height)
          if (key === undefined || h === 0 || prev.get(key) === h) continue
          next ??= new Map(prev)
          next.set(key, h)
        }
        return next ?? prev
      })
    })
    observer.current = ro
    // Rows drawn before this effect ran.
    area.current?.querySelectorAll('[data-key]').forEach((row) => ro.observe(row))
    return () => {
      ro.disconnect()
      observer.current = null
    }
  }, [itemHeight])

  /** Observes a drawn row; React 19 runs the returned function when the row goes away. */
  const measure = useCallback((el: HTMLDivElement) => {
    observer.current?.observe(el)
    return () => observer.current?.unobserve(el)
  }, [])

  const offsets: number[] = [0]
  for (const item of items)
    offsets.push(
      offsets[offsets.length - 1] + (itemHeight ?? heights.get(itemKey(item)) ?? estimateHeight)
    )
  const total = offsets[items.length]

  const all = viewport === 0
  const start = all ? 0 : Math.max(0, firstAfter(offsets, scrollTop) - overscan)
  const end = all
    ? items.length
    : Math.min(items.length, firstAfter(offsets, scrollTop + viewport) + 1 + overscan)

  useImperativeHandle(ref, () => ({
    scrollToKey: (key) => {
      const i = items.findIndex((item) => itemKey(item) === key)
      if (i < 0) return false
      // Without a height (jsdom) every row is drawn and there is nothing to scroll.
      if (area.current && viewport > 0) area.current.scrollTop = Math.max(0, offsets[i] - 8)
      return true
    }
  }))

  const nearEnd = viewport > 0 && scrollTop + viewport > total - nearEndPx
  // Fires again when the list grows (a new `total`) and is still near the end.
  const callback = useRef(onNearEnd)
  useEffect(() => {
    callback.current = onNearEnd
  })
  useEffect(() => {
    if (nearEnd) callback.current?.()
  }, [nearEnd, total])

  return (
    <div
      ref={area}
      role={role}
      aria-label={label}
      tabIndex={0}
      className={`relative overflow-y-auto ${className}`}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div className="relative" style={all ? undefined : { height: total }}>
        <div
          className={all ? undefined : 'absolute inset-x-0'}
          style={all ? undefined : { top: offsets[start] }}
        >
          {items.slice(start, end).map((item, i) => {
            const key = itemKey(item)
            return (
              <div
                key={key}
                data-key={key}
                role={itemRole}
                ref={itemHeight === undefined ? measure : undefined}
                style={itemHeight === undefined ? undefined : { height: itemHeight }}
              >
                {renderItem(item, start + i)}
              </div>
            )
          })}
        </div>
      </div>
      {footer}
    </div>
  )
}
