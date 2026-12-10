import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import {
  addDays,
  addMonths,
  describeRange,
  formatDayLong,
  formatMonth,
  formatRange,
  fromYmd,
  monthStart,
  quickRanges,
  toYmd,
  type DayRange,
  type Ymd
} from '../../lib/dates'
import { Button } from './Button'
import { Chip } from './Chip'

export interface DateRangePickerProps {
  /** The applied custom span, or null when a preset is in use. */
  value: DayRange | null
  today: Ymd
  /** First day with recorded usage; earlier days cannot be picked. */
  earliest?: Ymd | null
  onApply: (range: DayRange) => void
}

const WEEKDAYS = [
  ['Mo', 'Monday'],
  ['Tu', 'Tuesday'],
  ['We', 'Wednesday'],
  ['Th', 'Thursday'],
  ['Fr', 'Friday'],
  ['Sa', 'Saturday'],
  ['Su', 'Sunday']
] as const

/** Same day of the month, n months away, kept inside the target month. */
function shiftMonthKeepDay(s: Ymd, n: number): Ymd {
  const d = fromYmd(s)
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate()
  return toYmd(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last)))
}

/** Rows of seven cells (Monday first) for the month starting at `first`; null pads the edges. */
function monthWeeks(first: Ymd): (Ymd | null)[][] {
  const d0 = fromYmd(first)
  const offset = (d0.getDay() + 6) % 7
  const days = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate()
  const cells: (Ymd | null)[] = Array.from({ length: offset }, () => null)
  for (let i = 0; i < days; i++) cells.push(addDays(first, i))
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (Ymd | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/**
 * "Custom…" chip that opens a two-month calendar for picking a span of whole days. Non-modal
 * popover: Escape or Cancel closes it and returns focus to the chip; a click outside closes it.
 * The popover is positioned against the nearest `relative` ancestor, so the caller chooses its
 * anchor (the Overview anchors it to the whole period row so it has room for both months).
 */
export function DateRangePicker({
  value,
  today,
  earliest = null,
  onApply
}: DateRangePickerProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState<Ymd | null>(null)
  const [to, setTo] = useState<Ymd | null>(null)
  const [hover, setHover] = useState<Ymd | null>(null)
  const [left, setLeft] = useState<Ymd>(() => addMonths(today, -1))
  const [focusDay, setFocusDay] = useState<Ymd>(today)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const dayRefs = useRef(new Map<Ymd, HTMLButtonElement>())
  const pendingFocus = useRef(false)
  const dialogId = useId()

  const isDisabled = (d: Ymd): boolean => d > today || (earliest !== null && d < earliest)
  const clampDay = (d: Ymd): Ymd =>
    d > today ? today : earliest !== null && d < earliest ? earliest : d

  // Keeps `d` inside the two visible months.
  function reveal(d: Ymd, current: Ymd): Ymd {
    if (d < current) return monthStart(d)
    if (d >= addMonths(current, 2)) return addMonths(d, -1)
    return current
  }

  function moveFocus(d: Ymd): void {
    const next = clampDay(d)
    setFocusDay(next)
    setLeft((l) => reveal(next, l))
    pendingFocus.current = true
  }

  function openPicker(): void {
    setFrom(value?.from ?? null)
    setTo(value?.to ?? null)
    setHover(null)
    const start = clampDay(value?.from ?? today)
    setLeft(reveal(start, addMonths(value?.to ?? today, -1)))
    setFocusDay(start)
    pendingFocus.current = true
    setOpen(true)
  }

  function close(returnFocus: boolean): void {
    setOpen(false)
    if (returnFocus) trigger.current?.focus()
  }

  useEffect(() => {
    if (!open || !pendingFocus.current) return
    pendingFocus.current = false
    dayRefs.current.get(focusDay)?.focus()
  }, [open, focusDay, left])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent): void {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function pick(day: Ymd): void {
    setFocusDay(day)
    if (from === null || to !== null) {
      setFrom(day)
      setTo(null)
    } else if (day < from) {
      setTo(from)
      setFrom(day)
    } else {
      setTo(day)
    }
  }

  function onDayKey(e: KeyboardEvent, day: Ymd): void {
    const dow = (fromYmd(day).getDay() + 6) % 7
    const target: Record<string, () => Ymd> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      PageUp: () => shiftMonthKeepDay(day, -1),
      PageDown: () => shiftMonthKeepDay(day, 1),
      Home: () => addDays(day, -dow),
      End: () => addDays(day, 6 - dow)
    }
    const next = target[e.key]
    if (!next) return
    e.preventDefault()
    moveFocus(next())
  }

  // The span to highlight: the draft, or the start plus the hovered or focused day.
  const end = to ?? (from !== null ? hover : null)
  const lo = from !== null && end !== null && end < from ? end : from
  const hi = from !== null && end !== null && end < from ? from : end
  const ready = from !== null && to !== null
  const right = addMonths(left, 1)

  function renderMonth(first: Ymd): React.JSX.Element {
    return (
      <table key={first} role="grid" aria-label={formatMonth(first)} className="border-collapse">
        <caption className="pb-2 text-sm font-semibold">{formatMonth(first)}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map(([short, long]) => (
              <th
                key={short}
                scope="col"
                abbr={long}
                className="pb-1 text-2xs font-normal text-ink-muted"
              >
                {short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody onMouseLeave={() => setHover(null)}>
          {monthWeeks(first).map((week, w) => (
            <tr key={w}>
              {week.map((day, i) => {
                if (day === null) return <td key={`pad${i}`} />
                const edge = day === lo || day === hi
                const inside = lo !== null && hi !== null && day > lo && day < hi
                return (
                  <td key={day} role="gridcell" aria-selected={edge || inside} className="p-0">
                    <button
                      ref={(el) => {
                        if (el) dayRefs.current.set(day, el)
                        else dayRefs.current.delete(day)
                      }}
                      type="button"
                      disabled={isDisabled(day)}
                      tabIndex={day === focusDay ? 0 : -1}
                      aria-label={formatDayLong(day)}
                      aria-current={day === today ? 'date' : undefined}
                      onClick={() => pick(day)}
                      onKeyDown={(e) => onDayKey(e, day)}
                      onMouseEnter={() => setHover(day)}
                      onFocus={() => setHover(day)}
                      className={`h-8 w-9 cursor-pointer text-sm tabular-nums disabled:cursor-default disabled:text-ink-muted disabled:opacity-50 ${
                        edge
                          ? 'rounded-small bg-accent font-semibold text-accent-ink'
                          : inside
                            ? 'bg-accent-soft text-accent-strong'
                            : 'rounded-small text-ink enabled:hover:bg-accent-soft'
                      } ${day === today && !edge ? 'font-semibold underline underline-offset-4' : ''}`}
                    >
                      {Number(day.slice(8))}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  return (
    <div>
      <Chip
        ref={trigger}
        selected={value !== null}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-label={value ? `Custom period, ${formatRange(value)}` : undefined}
        onClick={() => (open ? close(false) : openPicker())}
      >
        {value ? formatRange(value) : 'Custom…'}
      </Chip>

      {open ? (
        <div
          ref={panel}
          id={dialogId}
          role="dialog"
          aria-label="Choose a custom period"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              close(true)
            }
          }}
          className="absolute top-full left-0 z-40 mt-2 flex w-max max-w-[calc(100vw-32px)] overflow-auto rounded-overlay border border-rule bg-panel text-ink shadow-overlay"
        >
          <nav
            aria-label="Shortcuts"
            className="flex w-36 shrink-0 flex-col gap-1 border-r border-rule bg-page p-2"
          >
            {quickRanges(today).map((q) => {
              const f = clampDay(q.range.from)
              const t = q.range.to < f ? f : q.range.to
              const current = from === f && to === t
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-current={current ? 'true' : undefined}
                  className={`w-full cursor-pointer rounded-small px-3 py-2 text-left text-sm ${
                    current
                      ? 'bg-accent-soft font-semibold text-accent-strong'
                      : 'text-ink hover:bg-accent-soft'
                  }`}
                  onClick={() => {
                    setFrom(f)
                    setTo(t)
                    setFocusDay(f)
                    setLeft(reveal(t, addMonths(t, -1)))
                  }}
                >
                  {q.label}
                </button>
              )
            })}
          </nav>
          <div className="flex flex-col gap-4 p-4">
            <div className="flex items-start gap-2">
              <button
                type="button"
                className="cursor-pointer rounded-small px-2 py-1 text-md hover:bg-accent-soft disabled:cursor-default disabled:opacity-50"
                aria-label="Previous month"
                disabled={earliest !== null && left <= monthStart(earliest)}
                onClick={() => setLeft(addMonths(left, -1))}
              >
                ‹
              </button>
              <div className="flex gap-6">
                {renderMonth(left)}
                {renderMonth(right)}
              </div>
              <button
                type="button"
                className="cursor-pointer rounded-small px-2 py-1 text-md hover:bg-accent-soft disabled:cursor-default disabled:opacity-50"
                aria-label="Next month"
                disabled={right >= monthStart(today)}
                onClick={() => setLeft(addMonths(left, 1))}
              >
                ›
              </button>
            </div>
            <div className="flex items-center justify-between gap-6 border-t border-rule pt-3">
              <span className="text-sm text-ink-muted" aria-live="polite">
                {ready
                  ? describeRange({ from, to })
                  : from !== null
                    ? 'Now choose the last day.'
                    : 'Choose the first day.'}
              </span>
              <div className="flex shrink-0 gap-2">
                <Button onClick={() => close(true)}>Cancel</Button>
                <Button
                  variant="primary"
                  disabled={!ready}
                  onClick={() => {
                    if (!ready) return
                    onApply({ from, to })
                    close(true)
                  }}
                >
                  Apply
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
