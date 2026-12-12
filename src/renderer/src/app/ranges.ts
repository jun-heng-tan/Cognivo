import type { DashboardRangeId, DashboardRangeInfo, DashboardSelection } from '@shared/ipc-contract'
import { DASHBOARD_RANGES } from '@shared/ipc-contract'
import { isYmd, ymdInZone, type Ymd } from '../lib/dates'

export const RANGE_OPTIONS: readonly { value: DashboardRangeId; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'all', label: 'All history' }
]

const RANGE_KEY = 'cognivo.range'
const CUSTOM_KEY = 'cognivo.range.custom'
export const DEFAULT_RANGE: DashboardRangeId = '30d'

/** The saved period: a preset id, or 'custom' with the span stored beside it. */
export function loadRange(): DashboardSelection {
  try {
    const v = localStorage.getItem(RANGE_KEY)
    if (v !== null && (DASHBOARD_RANGES as readonly string[]).includes(v)) {
      return { range: v as DashboardRangeId }
    }
    if (v === 'custom') {
      const c = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? 'null') as {
        from?: unknown
        to?: unknown
      } | null
      if (c && isYmd(c.from) && isYmd(c.to) && c.from <= c.to) {
        return { range: 'custom', from: c.from, to: c.to }
      }
    }
  } catch {
    /* storage unavailable or corrupt */
  }
  return { range: DEFAULT_RANGE }
}

export function saveRange(selection: DashboardSelection): void {
  try {
    localStorage.setItem(RANGE_KEY, selection.range)
    if (selection.range === 'custom') {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify({ from: selection.from, to: selection.to }))
    }
  } catch {
    /* storage unavailable */
  }
}

/** A stable key for a selection, for refetching when it changes. */
export function selectionKey(s: DashboardSelection): string {
  return s.range === 'custom' ? `custom:${s.from}:${s.to}` : s.range
}

/**
 * The whole local days a resolved range covers, in main's time zone, for the Sessions date filter
 * (start date, inclusive). All history has none, so an old date filter is cleared.
 */
export function rangeDays(r: DashboardRangeInfo): { from: Ymd | null; to: Ymd | null } {
  if (r.id === 'all' || r.fromIso === null) return { from: null, to: null }
  return { from: ymdInZone(r.fromIso, r.timeZone), to: ymdInZone(r.toIso, r.timeZone) }
}
