import type { DashboardRangeId, DashboardSelection } from '@shared/ipc-contract'
import { DASHBOARD_RANGES } from '@shared/ipc-contract'
import { isYmd } from '../lib/dates'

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
