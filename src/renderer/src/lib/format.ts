/** Formats integer micro-dollars (1 USD = 1,000,000) for display. Never computes money. */
export function formatUsd(microUsd: number): string {
  const dollars = microUsd / 1_000_000
  const digits = Math.abs(dollars) < 1 && dollars !== 0 ? 4 : 2
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(dollars)
}

const NF = new Intl.NumberFormat('en-US')

/** Whole number with thousands separators. */
export function formatCount(n: number): string {
  return NF.format(n)
}

/** Token counts: full figure, or k / M above 10,000 (tables only). */
export function formatTokens(n: number, abbreviate = false): string {
  if (abbreviate && Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (abbreviate && Math.abs(n) >= 10_000) return `${Math.round(n / 1000)}k`
  return NF.format(n)
}

/** "45 min", "1 h 12 min", "under 1 min". */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'under 1 min'
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')} min`
}

/** Fraction (0.041) as a percentage with one decimal. */
export function formatPercent(fraction: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format(fraction)
}

const WHOLE_PERCENT = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0 })

/**
 * A change against a previous period (a fraction: 0.23 = +23%) as an arrow and a whole percent:
 * "▲ 23%", "▼ 12%", "▲ <1%" for a tiny change, "0%" for none. The arrow always sits beside the number.
 */
export function formatChange(fraction: number): string {
  if (fraction === 0) return WHOLE_PERCENT.format(0)
  const arrow = fraction > 0 ? '▲' : '▼'
  const abs = Math.abs(fraction)
  return abs < 0.005 ? `${arrow} <1%` : `${arrow} ${WHOLE_PERCENT.format(abs)}`
}

/** A mean rating (1 to 5) with one decimal: "4.2". */
export function formatRating(avg: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format(avg)
}

export const NOT_AVAILABLE = 'Not available'

/** Local time zone of the user's computer. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return NOT_AVAILABLE
  return d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
}

/** "14:05:09" in the local time zone, for the time of a call. */
export function formatClock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return NOT_AVAILABLE
  return d.toLocaleTimeString('en-GB', { hourCycle: 'h23' })
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return NOT_AVAILABLE
  return d.toLocaleDateString('en-US', { dateStyle: 'medium' })
}

/** Axis label for a chart bucket at the given granularity. */
export function formatBucket(iso: string, granularity: 'hour' | 'day' | 'week'): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return NOT_AVAILABLE
  if (granularity === 'hour') return d.toLocaleTimeString('en-US', { hour: 'numeric' })
  const day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return granularity === 'week' ? `Week of ${day}` : day
}

/** The resolved span of a dashboard range, in local time. */
export function formatSpan(
  fromIso: string | null,
  toIso: string,
  granularity: 'hour' | 'day' | 'week'
): string {
  const f = granularity === 'hour' ? formatDateTime : formatDate
  return fromIso === null ? `Everything up to ${f(toIso)}` : `${f(fromIso)} to ${f(toIso)}`
}

/** "3 hours ago". Pair it with an absolute time in a title. */
export function formatRelative(iso: string, now: number): string {
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return NOT_AVAILABLE
  const seconds = Math.round((t - now) / 1000)
  const rtf = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' })
  const abs = Math.abs(seconds)
  if (abs < 60) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour')
  return rtf.format(Math.round(seconds / 86400), 'day')
}

/** Plain-language reason for a value that is not available. */
export function reasonText(reason: string | undefined): string | undefined {
  switch (reason) {
    case 'no_activity':
      return 'There was no activity in this range.'
    case 'no_tool_calls':
      return 'No tool calls were made in this range.'
    case 'unpriced':
      return 'Unpriced model'
    case 'incomplete':
      return 'Missing token counts'
    case 'pricing_unavailable':
      return 'Prices not loaded'
    case 'no_usage':
      return 'There were no requests in this range.'
    case 'missing_times':
      return 'Start or end time not recorded'
    case 'no_error_data':
      return 'Tool results not recorded'
    case 'not_computed':
      return 'Not calculated yet. Choose Sync now.'
    case 'no_turns':
      return 'No typed prompts recorded'
    case 'missing_durations':
      return 'Turn durations not recorded'
    case 'no_responses':
      return 'No responses attributed'
    case 'no_permission_data':
      return 'Permission decisions not recorded'
    case 'no_errored_calls':
      return 'No errored calls'
    case 'session_start':
      return 'Before the first typed prompt'
    case 'no_api_time':
      return 'Claude Code recorded no API time'
    case 'not_recorded':
      return 'Claude Code recorded no line counts'
    default:
      return undefined
  }
}
