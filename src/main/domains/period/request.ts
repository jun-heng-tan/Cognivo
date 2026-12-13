// The validated dashboard selection, shared by the Overview and Projects.
import { dashboardSelectionSchema } from '@shared/contract/dashboard.schema'
import type { DashboardSelection } from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { dayDiff, defaultTimeZone, formatYmd, localYmd, parseYmd } from '@main/common/time'

export interface DashboardOptions {
  now?: () => Date
  timeZone?: string
}

/**
 * Returns the validated selection, or null for anything else. A custom span must be two real
 * calendar days with from <= to and from not after today; a `to` after today is clamped to today.
 */
export function parseDashboardRequest(
  input: unknown,
  opts: DashboardOptions = {}
): DashboardSelection | null {
  const selection = parseInput(dashboardSelectionSchema, input)
  if (selection === null || selection.range !== 'custom') return selection
  const from = parseYmd(selection.from)
  const to = parseYmd(selection.to)
  if (from === null || to === null) return null
  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const today = localYmd(nowMs, opts.timeZone ?? defaultTimeZone())
  if (dayDiff(from, today) < 0) return null
  return {
    range: 'custom',
    from: formatYmd(from),
    to: formatYmd(dayDiff(today, to) > 0 ? today : to)
  }
}
