// Time zone helpers for dashboard bucketing. Pure; the zone is always passed in.
import type { Ymd } from '@shared/ymd'

export { parseYmd, type Ymd } from '@shared/ymd'

const HOUR = 3_600_000
const DAY = 86_400_000

const formatters = new Map<string, Intl.DateTimeFormat>()
function fmt(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric'
    })
    formatters.set(timeZone, f)
  }
  return f
}

function parts(ms: number, timeZone: string): Ymd & { h: number; mi: number; s: number } {
  const o: Record<string, number> = {}
  for (const p of fmt(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') o[p.type] = Number(p.value)
  }
  return {
    y: o['year']!,
    m: o['month']!,
    d: o['day']!,
    h: o['hour']!,
    mi: o['minute']!,
    s: o['second']!
  }
}

export function localYmd(ms: number, timeZone: string): Ymd {
  const { y, m, d } = parts(ms, timeZone)
  return { y, m, d }
}

function offsetMs(ms: number, timeZone: string): number {
  const p = parts(ms, timeZone)
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000
}

/** UTC instant (ms) of local midnight at the start of the given calendar day. */
export function localMidnight({ y, m, d }: Ymd, timeZone: string): number {
  const guess = Date.UTC(y, m - 1, d)
  const o1 = offsetMs(guess, timeZone)
  let t = guess - o1
  const o2 = offsetMs(t, timeZone)
  if (o2 !== o1) t = guess - o2
  return t
}

/** Calendar-day arithmetic, independent of DST. */
export function addDays({ y, m, d }: Ymd, n: number): Ymd {
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** 'YYYY-MM-DD', zero padded. */
export function formatYmd({ y, m, d }: Ymd): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function ymdKey({ y, m, d }: Ymd): string {
  return `${y}-${m}-${d}`
}

/** Monday of the week containing the given day. */
export function weekStart(v: Ymd): Ymd {
  const dow = new Date(Date.UTC(v.y, v.m - 1, v.d)).getUTCDay()
  return addDays(v, -((dow + 6) % 7))
}

export function dayDiff(a: Ymd, b: Ymd): number {
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / DAY)
}

export function floorHour(ms: number): number {
  return ms - (((ms % HOUR) + HOUR) % HOUR)
}

export function defaultTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export const HOUR_MS = HOUR
