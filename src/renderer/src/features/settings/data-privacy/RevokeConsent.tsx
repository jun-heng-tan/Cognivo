import { useState } from 'react'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Panel } from '@renderer/components/ui/Panel'
import { useConsent } from '@renderer/app/providers/ConsentProvider'

/** Revoke consent, with its confirmation. Renders only while consent is granted. */
export function RevokeConsent({
  headingLevel = 2
}: {
  headingLevel?: 2 | 3
}): React.JSX.Element | null {
  const { state, revoke } = useConsent()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (state?.status !== 'granted') return null

  async function confirmRevoke(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await revoke()
      setConfirming(false)
    } catch {
      setError('Consent could not be revoked. Nothing was changed. Try again.')
    }
    setBusy(false)
  }

  return (
    <>
      <Panel title="Revoke consent" headingLevel={headingLevel} tone="danger">
        {error !== null && !confirming ? <Banner tone="error">{error}</Banner> : null}
        <p className="m-0 text-sm text-ink-muted">
          <strong className="text-ink">Revoking stops syncing and hides your data.</strong> It
          deletes nothing. There is no pause option: syncing runs whenever consent is granted.
        </p>
        <div className="mt-4 flex justify-end">
          <Button variant="destructive" onClick={() => setConfirming(true)}>
            Revoke consent
          </Button>
        </div>
      </Panel>
      {confirming ? (
        <ConfirmDialog
          title="Revoke consent?"
          confirmLabel="Revoke consent"
          destructive
          busy={busy}
          onConfirm={() => void confirmRevoke()}
          onCancel={() => setConfirming(false)}
        >
          <p>
            Syncing stops. No data is deleted. Your stored data stays hidden until you grant consent
            again.
          </p>
          {error !== null ? <Banner tone="error">{error}</Banner> : null}
        </ConfirmDialog>
      ) : null}
    </>
  )
}
