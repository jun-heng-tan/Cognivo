import { useState } from 'react'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Panel } from '@renderer/components/ui/Panel'
import { ipc } from '@renderer/data/ipc'
import { useConsent } from '@renderer/app/providers/ConsentProvider'

type Phase = 'idle' | 'deleting' | 'relaunching'

const GENERIC = 'Cognivo could not delete the database. Quit and reopen Cognivo, then try again.'
const MESSAGES = {
  sync_still_running: 'A sync is still stopping. Try again in a moment.',
  delete_failed:
    'The database could not be deleted. Quit and reopen Cognivo before doing anything else.',
  confirmation_required: GENERIC
} as const

/** Available in every consent state: it deletes imported data only. */
export function DeleteDatabase({
  openRequest = 0,
  headingLevel = 2
}: {
  openRequest?: number
  headingLevel?: 2 | 3
}): React.JSX.Element {
  const { state } = useConsent()
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const granted = state?.status === 'granted'

  // "Delete it now" in the stored-data notice asks this panel to open its confirmation.
  const [seenRequest, setSeenRequest] = useState(openRequest)
  if (openRequest !== seenRequest) {
    setSeenRequest(openRequest)
    setError(null)
    setOpen(true)
  }

  async function onConfirm(): Promise<void> {
    setPhase('deleting')
    setError(null)
    try {
      const result = await ipc.database.delete('DELETE')
      if (result.ok) {
        setPhase('relaunching')
        return
      }
      setError(MESSAGES[result.code] ?? GENERIC)
    } catch {
      setError(GENERIC)
    }
    setPhase('idle')
  }

  return (
    <Panel title="Delete database" headingLevel={headingLevel} tone="danger">
      {error !== null && !open ? <Banner tone="error">{error}</Banner> : null}
      <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
        <li>
          <strong>Deletes</strong> all imported data and your labels and notes (titles, projects,
          tasks, task types, tags, ratings and rating notes): the database and its companion files.
          Labels cannot be re-imported.
        </li>
        <li>
          <strong>Keeps</strong> consent, sources, the retention setting and logs. Claude&apos;s own
          history files are never touched.
        </li>
        <li>
          <strong>Cognivo relaunches automatically.</strong> Because consent stays granted, the
          startup sync re-imports what your retention setting allows.
        </li>
      </ul>
      <p className="m-0 mt-4 border-t border-rule pt-3 text-xs text-ink-muted">
        Tip: for a full reset, revoke consent first, then delete the database.
      </p>
      <div className="mt-4 flex justify-end">
        <Button
          variant="destructive"
          disabled={phase !== 'idle'}
          onClick={() => {
            setError(null)
            setOpen(true)
          }}
        >
          Delete database…
        </Button>
      </div>
      {open ? (
        <ConfirmDialog
          title="Delete the database?"
          confirmLabel={phase === 'idle' ? 'Delete and relaunch' : 'Deleting…'}
          destructive
          typedConfirmation="DELETE"
          busy={phase !== 'idle'}
          onConfirm={() => void onConfirm()}
          onCancel={() => setOpen(false)}
        >
          <p>
            This deletes <strong>all imported data and your labels and notes</strong> (the database
            and its companion files). Your labels cannot be re-imported.
          </p>
          <ul className="my-[1em] list-disc pl-10">
            <li>
              <strong>Kept:</strong> consent, sources, the retention setting and logs.
            </li>
            <li>Claude&apos;s own history files are never touched.</li>
            <li>
              <strong>Cognivo relaunches automatically.</strong> Any running sync is stopped first.
            </li>
            <li>
              {granted
                ? 'Consent stays granted, so the startup sync re-imports what your retention setting allows.'
                : 'Consent is not granted, so nothing is re-imported until you grant it.'}
            </li>
          </ul>
          <p role="status">
            {phase === 'relaunching'
              ? 'Relaunching Cognivo…'
              : phase === 'deleting'
                ? 'Deleting the database…'
                : ''}
          </p>
          {error !== null ? <Banner tone="error">{error}</Banner> : null}
        </ConfirmDialog>
      ) : null}
    </Panel>
  )
}
