import { useEffect, useState } from 'react'
import type { DataSummary } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/Button'
import { Panel } from '@renderer/components/ui/Panel'
import { formatCount, formatDate } from '@renderer/lib/format'
import { ipc } from '@renderer/data/ipc'
import { useConsent } from '@renderer/app/providers/ConsentProvider'

type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; data: DataSummary }

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`
}

export interface StoredDataProps {
  /** Changes when the summary should be read again (a sync finished, retention changed). */
  refreshKey: number
  /** Revoked state: opens the Delete database confirmation. */
  onDeleteNow?: () => void
}

export function StoredData({ refreshKey, onDeleteNow }: StoredDataProps): React.JSX.Element {
  const { granted, state } = useConsent()
  const revoked = state?.status === 'revoked'
  const [load, setLoad] = useState<Load>({ kind: 'loading' })

  // Not granted and Outdated never request the summary. Revoked reads it for the count and size.
  useEffect(() => {
    if (!granted && !revoked) return
    let stale = false
    ipc.data
      .summary()
      .then((r) => {
        if (!stale) setLoad(r.ok ? { kind: 'ready', data: r.data } : { kind: 'error' })
      })
      .catch(() => {
        if (!stale) setLoad({ kind: 'error' })
      })
    return () => {
      stale = true
    }
  }, [granted, revoked, refreshKey])

  const d = load.kind === 'ready' ? load.data : null
  const stat = (label: string, value: string): React.JSX.Element => (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="m-0 text-md font-semibold tabular-nums">{value}</dd>
    </div>
  )
  const range =
    d?.oldestActivity && d.newestActivity
      ? `${formatDate(d.oldestActivity)} to ${formatDate(d.newestActivity)}`
      : 'No activity yet'

  return (
    <Panel title="Stored on this computer">
      {!granted && !revoked ? (
        <p className="m-0 text-sm text-ink-muted">Hidden until consent is granted.</p>
      ) : load.kind === 'loading' ? (
        <p className="m-0 text-sm text-ink-muted">Loading</p>
      ) : load.kind === 'error' || d === null ? (
        <p className="m-0 text-sm text-ink-muted">The stored-data figures could not be loaded.</p>
      ) : revoked ? (
        <>
          <p className="mb-3 text-sm">
            Consent is revoked, but{' '}
            <strong>
              {formatCount(d.sessions)} {d.sessions === 1 ? 'session' : 'sessions'}
            </strong>{' '}
            ({formatBytes(d.dbSizeBytes)}) are still stored on this device. They are hidden until
            you grant consent again.
          </p>
          {onDeleteNow ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 [&_p]:min-w-[15rem] [&_p]:flex-1">
              <span />
              <Button variant="destructive" onClick={onDeleteNow}>
                Delete it now
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <dl className="m-0 grid grid-cols-[1fr_1fr_1fr_2fr] items-start gap-4 overflow-x-auto">
            {stat('Database size', formatBytes(d.dbSizeBytes))}
            {stat('Sessions', formatCount(d.sessions))}
            {stat('Messages', formatCount(d.messages))}
            {stat('Oldest to newest activity', range)}
          </dl>
          <dl className="m-0 mt-6 grid grid-cols-[1fr_1fr_1fr_2fr] items-start gap-4 overflow-x-auto">
            {stat('Sessions with unpriced usage', formatCount(d.sessionsWithUnpricedUsage))}
            {stat('Sessions with your labels or notes', formatCount(d.labelledSessions))}
            {d.sessionsWithoutActivityTime > 0
              ? stat('Sessions without activity time', formatCount(d.sessionsWithoutActivityTime))
              : null}
          </dl>
          <ul className="m-0 mt-6 list-none space-y-1 border-t border-rule p-0 pt-3 text-xs text-ink-muted">
            <li>
              <strong className="font-semibold">Sessions with unpriced usage:</strong> sessions that
              used a model without a price, so their cost is not fully counted.
            </li>
            <li>
              <strong className="font-semibold">Sessions with your labels or notes:</strong>{' '}
              sessions you saved a title, project, task, task type, tag, rating or note for. These
              are stored only in Cognivo.
            </li>
            {d.sessionsWithoutActivityTime > 0 ? (
              <li>
                <strong className="font-semibold">Sessions without activity time:</strong> retention
                never removes these.
              </li>
            ) : null}
          </ul>
        </>
      )}
    </Panel>
  )
}
