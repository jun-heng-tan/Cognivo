import { useEffect } from 'react'
import type { DashboardData, DashboardSelection } from '../../../../shared/ipc-contract'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { KpiRow } from './sections/KpiRow'
import { HealthPlaceholders, UsageWindowPlaceholder } from './sections/Placeholders'
import { SpendByModel } from './sections/SpendByModel'
import { SpendByProject } from './sections/SpendByProject'
import { SpendPerDay } from './sections/SpendPerDay'
import { Summary } from './sections/Summary'
import { TokenUsage } from './sections/TokenUsage'
import { useDashboard } from './useDashboard'

export interface DashboardProps {
  range: DashboardSelection
  /** Bumped by the caller when a sync finishes. */
  refreshKey: number
  canSync: boolean
  onSync: () => void
  onLoaded: (data: DashboardData) => void
  lastSyncedAt: string | null
  /** Current time, owned by the caller so render stays pure. */
  now: number
  /** Called when main reports that consent is missing, so the shell can show the pop-up. */
  onNoConsent?: () => void
  /** Opens the Pricing page. */
  onOpenPricing?: () => void
}

export function Dashboard({
  range,
  refreshKey,
  canSync,
  onSync,
  onLoaded,
  lastSyncedAt,
  now,
  onNoConsent,
  onOpenPricing
}: DashboardProps): React.JSX.Element {
  const { data, loading, failed, noConsent, retry } = useDashboard(range, refreshKey)

  // Report the resolved span to the header whenever fresh data arrives.
  useEffect(() => {
    if (data) onLoaded(data)
  }, [data, onLoaded])

  useEffect(() => {
    if (noConsent) onNoConsent?.()
  }, [noConsent, onNoConsent])

  const syncAction = (
    <Button variant="primary" disabled={!canSync} onClick={onSync}>
      Sync now
    </Button>
  )

  if (!data) {
    if (noConsent) {
      return <Banner tone="info">Your usage is hidden until consent is granted.</Banner>
    }
    if (failed) {
      return (
        <Banner
          tone="error"
          action={
            <Button onClick={retry} disabled={loading}>
              Try again
            </Button>
          }
        >
          The dashboard could not be loaded. Choose Try again.
        </Banner>
      )
    }
    return (
      <p className="m-0 text-ink-muted" aria-busy="true">
        Loading your usage
      </p>
    )
  }

  const h = data.headline
  const hasActivity =
    h.sessions.value > 0 || data.points.some((p) => p.microUsd !== null) || data.byModel.length > 0
  if (!hasActivity) {
    return (
      <EmptyState title="No usage to show yet" action={syncAction}>
        This screen will show your spend, sessions, projects, models and tokens for the range you
        pick. Sync your Claude Code history to fill it in, or choose a longer range.
      </EmptyState>
    )
  }

  return (
    <div className="flex flex-col gap-4" aria-busy={loading}>
      {failed ? (
        <Banner
          tone="error"
          action={
            <Button onClick={retry} disabled={loading}>
              Try again
            </Button>
          }
        >
          The dashboard could not be refreshed. These figures may be out of date.
        </Banner>
      ) : null}
      {data.costsStale ? (
        <Banner
          tone="info"
          action={onOpenPricing ? <Button onClick={onOpenPricing}>Open Pricing</Button> : undefined}
        >
          Prices have changed since these costs were calculated. Recalculate costs on the Pricing
          page to update them.
        </Banner>
      ) : null}
      <KpiRow data={data} />
      <SpendPerDay data={data} />
      <HealthPlaceholders />
      <SpendByProject data={data} />
      <SpendByModel data={data} onOpenPricing={onOpenPricing} />
      <TokenUsage data={data} />
      <UsageWindowPlaceholder />
      <Summary lastSyncedAt={lastSyncedAt} now={now} />
    </div>
  )
}
