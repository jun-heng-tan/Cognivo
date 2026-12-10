import { Panel } from '@renderer/components/ui/Panel'
import { formatDateTime, formatRelative } from '@renderer/lib/format'

export function Summary({
  lastSyncedAt,
  now
}: {
  lastSyncedAt: string | null
  now: number
}): React.JSX.Element {
  return (
    <Panel title="Summary">
      <p className="m-0 text-sm text-ink-muted">
        {lastSyncedAt ? (
          <>
            Data last updated{' '}
            <span title={formatDateTime(lastSyncedAt)}>{formatRelative(lastSyncedAt, now)}</span>
            .{' '}
          </>
        ) : (
          'Data has not been updated yet. '
        )}
        Figures are measured from your Claude Code history. Spend is the cost Claude Code recorded
        for sessions that have ended and is not a bill.
      </p>
    </Panel>
  )
}
