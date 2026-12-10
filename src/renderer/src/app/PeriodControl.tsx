import type { DashboardData, DashboardSelection } from '../../../shared/ipc-contract'
import { DateRangePicker } from '../components/ui/DateRangePicker'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import type { Ymd } from '../lib/dates'
import { formatSpan } from '../lib/format'
import { RANGE_OPTIONS } from './ranges'

export interface PeriodControlProps {
  value: DashboardSelection
  onChange: (selection: DashboardSelection) => void
  today: Ymd
  earliest: Ymd | null
  /** The span main resolved for the current selection, once loaded. */
  span: DashboardData['range'] | null
}

/** The Overview period chips: four presets plus "Custom…" for a span of whole days. */
export function PeriodControl({
  value,
  onChange,
  today,
  earliest,
  span
}: PeriodControlProps): React.JSX.Element {
  const custom = value.range === 'custom' ? { from: value.from, to: value.to } : null
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="relative flex flex-wrap items-center gap-2">
        <SegmentedControl
          label="Period"
          options={RANGE_OPTIONS}
          value={value.range === 'custom' ? null : value.range}
          onChange={(range) => onChange({ range })}
        />
        <DateRangePicker
          value={custom}
          today={today}
          earliest={earliest}
          onApply={(r) => onChange({ range: 'custom', ...r })}
        />
      </div>
      {span ? (
        <span className="text-sm text-ink-muted">
          {formatSpan(span.fromIso, span.toIso, span.granularity)}
        </span>
      ) : null}
    </div>
  )
}
