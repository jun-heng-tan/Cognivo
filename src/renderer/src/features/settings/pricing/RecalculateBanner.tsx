import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { ProgressBar } from '@renderer/components/ui/ProgressBar'

export const STALE_TEXT =
  'Prices have changed. Costs shown elsewhere in Cognivo still use the previous prices. Recalculate costs to apply the new prices to all stored usage. This uses token counts already stored in Cognivo, including sessions Claude has since removed. It does not read or change Claude’s files, and it deletes nothing. Past cost figures will change.'

export interface RecalculateBannerProps {
  granted: boolean
  syncRunning: boolean
  /** Null when no recalculation is running. */
  progress: { sessionsDone: number; sessionsTotal: number } | null
  error: string | null
  onRecalculate: () => void
}

export function RecalculateBanner({
  granted,
  syncRunning,
  progress,
  error,
  onRecalculate
}: RecalculateBannerProps): React.JSX.Element {
  const running = progress !== null
  const label = running
    ? 'Recalculating…'
    : syncRunning
      ? 'Waiting for sync to finish'
      : !granted
        ? 'Grant consent in Data & privacy to recalculate'
        : 'Recalculate costs'
  return (
    <div className="flex flex-col gap-2">
      <Banner
        tone="info"
        action={
          <Button
            variant="primary"
            disabled={running || syncRunning || !granted}
            aria-busy={running}
            onClick={onRecalculate}
          >
            {label}
          </Button>
        }
      >
        {STALE_TEXT}
      </Banner>
      {progress ? (
        <div className="flex flex-col gap-1">
          <p role="status" className="m-0 text-sm text-ink-muted">
            Recalculating costs: {progress.sessionsDone} of {progress.sessionsTotal} sessions
          </p>
          <ProgressBar
            label="Recalculation progress"
            value={
              progress.sessionsTotal > 0 ? progress.sessionsDone / progress.sessionsTotal : null
            }
          />
        </div>
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </div>
  )
}
