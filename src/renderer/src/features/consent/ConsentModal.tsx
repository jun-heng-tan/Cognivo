import { useState } from 'react'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { ipc } from '../../data/ipc'
import { ConsentDetails } from './ConsentDetails'
import { SourceSetupStep } from './SourceSetupStep'

export interface ConsentModalProps {
  /** Grants consent. Rejects when it could not be saved. */
  onGrant: () => Promise<void>
  /** Non-dismissible form (app launch): closes the pop-up in place. Nothing is stored. */
  onNotNow?: () => void
  /** First run only: quits the app. */
  onQuit?: () => void
  /** First run: shows "Step 1 of 2". */
  firstRun?: boolean
  /** Opens directly at source setup (consent already granted, no sources saved). */
  initialStep?: 'consent' | 'setup'
  /** Dismissible form (opened from Settings): the user can cancel. */
  onCancel?: () => void
  /** The pop-up flow is over (no setup needed, or setup done): publish the granted state. */
  onFinish?: () => void
  /** True for a policy-version re-consent: it never shows source setup. */
  skipSetup?: boolean
}

/**
 * The one consent pop-up. Without `onCancel` it cannot be dismissed: no close button,
 * Esc or outside click. Granting never starts a sync. After Grant, only a first-time user (no
 * sources saved, not a policy re-consent) continues to source setup, which starts one sync.
 */
export function ConsentModal({
  onGrant,
  onNotNow,
  onQuit,
  firstRun = false,
  initialStep = 'consent',
  onCancel,
  onFinish,
  skipSetup = false
}: ConsentModalProps): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<'consent' | 'setup'>(initialStep)

  async function needsSetup(): Promise<boolean> {
    if (skipSetup) return false
    try {
      const r = await ipc.sources.list()
      return r.ok && r.sources.length === 0
    } catch {
      // Unknown: do not block the user. Sources & sync explains how to add one.
      return false
    }
  }

  async function grant(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await onGrant()
    } catch {
      setError('We could not save your choice. Choose Grant consent to try again.')
      setBusy(false)
      return
    }
    if (await needsSetup()) setStep('setup')
    else onFinish?.()
  }

  if (step === 'setup') return <SourceSetupStep onFinish={() => onFinish?.()} />

  return (
    <Modal
      title="Before Cognivo reads anything"
      size="wide"
      dismissible={onCancel !== undefined}
      onClose={onCancel}
      footer={
        <>
          {onCancel ? (
            <Button onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          ) : null}
          {onQuit ? (
            <Button onClick={onQuit} disabled={busy}>
              Quit app
            </Button>
          ) : null}
          {onNotNow ? (
            <Button onClick={onNotNow} disabled={busy}>
              Not now
            </Button>
          ) : null}
          <Button
            variant="primary"
            onClick={() => void grant()}
            disabled={busy}
            data-testid="consent-grant"
          >
            Grant consent
          </Button>
        </>
      }
    >
      {firstRun ? (
        <p className="mb-2 text-sm font-semibold text-accent">Step 1 of 2 · Consent</p>
      ) : null}
      <ConsentDetails />
      {onNotNow ? (
        <p className="mb-4 text-sm text-ink-muted">
          Without consent, Settings, Delete database, Retention and Diagnostics still work.
        </p>
      ) : null}
      {error !== null ? <Banner tone="error">{error}</Banner> : null}
    </Modal>
  )
}
