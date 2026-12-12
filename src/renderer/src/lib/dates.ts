// Calendar-day helpers for the period picker. Days are local 'YYYY-MM-DD' strings; display only.

/** Local calendar day, 'YYYY-MM-DD'. */
export type Ymd = string

export interface DayRange {
  from: Ymd
  to: Ymd
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const pad = (n: number): string => String(n).padStart(2, '0')

export function toYmd(d: Date): Ymd {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The calendar day of an instant in an IANA time zone, 'YYYY-MM-DD' (main's zone, not the renderer's). */
export function ymdInZone(iso: string, timeZone: string): Ymd {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(iso))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Local midnight of the day. */
export function fromYmd(s: Ymd): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y!, m! - 1, d!)
}

/** True for a real calendar day in 'YYYY-MM-DD' form. */
export function isYmd(s: unknown): s is Ymd {
  if (typeof s !== 'string' || !YMD_RE.test(s)) return false
  return toYmd(fromYmd(s)) === s
}

export function todayYmd(now: number = Date.now()): Ymd {
  return toYmd(new Date(now))
}

/** Calendar-day arithmetic; DST-safe because it works on local dates, not milliseconds. */
export function addDays(s: Ymd, n: number): Ymd {
  const d = fromYmd(s)
  d.setDate(d.getDate() + n)
  return toYmd(d)
}

/** First day of the month containing s, moved by n months. */
export function addMonths(s: Ymd, n: number): Ymd {
  const d = fromYmd(s)
  return toYmd(new Date(d.getFullYear(), d.getMonth() + n, 1))
}

export function monthStart(s: Ymd): Ymd {
  return `${s.slice(0, 7)}-01`
}

/** Inclusive number of days from a to b. */
export function dayCount(a: Ymd, b: Ymd): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by!, bm! - 1, bd!) - Date.UTC(ay!, am! - 1, ad!)) / 86_400_000) + 1
}

const longFmt = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' })
const shortFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const monthFmt = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
const fullFmt = new Intl.DateTimeFormat('en-US', { dateStyle: 'full' })

/** "Oct 3, 2026". */
export function formatDay(s: Ymd): string {
  return longFmt.format(fromYmd(s))
}

/** "Saturday, October 3, 2026", for screen reader labels. */
export function formatDayLong(s: Ymd): string {
  return fullFmt.format(fromYmd(s))
}

/** "October 2026". */
export function formatMonth(s: Ymd): string {
  return monthFmt.format(fromYmd(s))
}

/** "Oct 3 – Oct 18, 2026"; one day is "Oct 3, 2026"; years differ: both dates in full. */
export function formatRange({ from, to }: DayRange): string {
  if (from === to) return formatDay(from)
  const first =
    from.slice(0, 4) === to.slice(0, 4) ? shortFmt.format(fromYmd(from)) : formatDay(from)
  return `${first} – ${formatDay(to)}`
}

/** "Oct 3 – Oct 18, 2026 · 16 days". */
export function describeRange(r: DayRange): string {
  const n = dayCount(r.from, r.to)
  return `${formatRange(r)} · ${n} ${n === 1 ? 'day' : 'days'}`
}

/** Shortcuts offered beside the calendar. */
export function quickRanges(today: Ymd): { label: string; range: DayRange }[] {
  const thisMonth = monthStart(today)
  const lastMonth = addMonths(today, -1)
  return [
    { label: 'This month', range: { from: thisMonth, to: today } },
    { label: 'Last month', range: { from: lastMonth, to: addDays(thisMonth, -1) } },
    { label: 'Last 90 days', range: { from: addDays(today, -89), to: today } },
    { label: 'This year', range: { from: `${today.slice(0, 4)}-01-01`, to: today } }
  ]
}
