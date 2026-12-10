import { useEffect, useRef, useState } from 'react'
import type { RecoveryCode } from '../../../../shared/ipc-contract'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Panel } from '../../components/ui/Panel'
import { ipc } from '../../lib/ipc'

export interface RecoveryProps {
  code: RecoveryCode
  userVersion?: number
  appSchemaVersion?: number
}

interface Copy {
  title: string
  display: string
  lead: string
  note: string
}

function copyFor(code: RecoveryCode, userVersion?: number, appVersion?: number): Copy {
  switch (code) {
    case 'cannot_open':
      return {
        title: 'Cognivo cannot open its database',
        display: 'DB_OPEN_FAILED',
        lead: 'The database file could not be opened, so the app cannot show your data.',
        note: 'This can happen after an interrupted shutdown or a damaged file. Resetting gives you a fresh database.'
      }
    case 'migration_failed':
      return {
        title: 'Cognivo could not update its database',
        display: 'DB_MIGRATION_FAILED',
        lead: 'The database could not be upgraded to the format this version of Cognivo needs.',
        note: "Resetting gives you a fresh database in the current format. Your data is rebuilt from Claude's files."
      }
    case 'newer_version': {
      const versions =
        userVersion !== undefined && appVersion !== undefined
          ? ` (schema ${userVersion}, this app supports ${appVersion})`
          : ''
      return {
        title: 'This database is from a newer Cognivo',
        display: 'DB_NEWER_VERSION',
        lead: `It was written by a newer app version than the one you are running${versions}.`,
        note: 'Your data is safe if you quit. Reinstall the newer version of Cognivo to keep using it, or reset to start fresh with this version.'
      }
    }
  }
}

export function Recovery({
  code,
  userVersion,
  appSchemaVersion
}: RecoveryProps): React.JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const copy = copyFor(code, userVersion, appSchemaVersion)

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  const run = async (action: () => Promise<{ ok: boolean }>, failure: string): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await action()
      // On success main relaunches or exits, so stay busy and do nothing more.
      if (!result.ok) throw new Error('refused')
    } catch {
      setError(failure)
      setBusy(false)
    }
    setConfirming(false)
  }

  return (
    <main
      className="flex min-h-full justify-center bg-page px-(--gutter) py-8 text-ink"
      aria-labelledby="recovery-title"
    >
      <div className="w-full max-w-(--measure)">
        <p className="mb-4 font-bold text-ink-muted">Cognivo</p>
        <Panel>
          <h1 id="recovery-title" ref={headingRef} tabIndex={-1} className="mb-2 text-lg font-bold">
            {copy.title}
          </h1>
          <p className="mb-4 leading-prose text-ink-muted">{copy.lead}</p>
          <p className="mb-1 text-sm font-bold text-ink-muted">Error code</p>
          <code className="mb-4 inline-block font-mono text-md font-bold">{copy.display}</code>
          <p className="mb-4 leading-prose">{copy.note}</p>
          <ul className="mb-4 list-disc pl-5 leading-prose text-ink-muted">
            <li>
              <strong>Reset database and relaunch</strong> deletes only the database files. Your
              settings and logs are kept.
            </li>
            <li>
              Imported data is rebuilt from Claude&apos;s files after the reset, subject to your
              retention setting. Claude&apos;s own files are never touched.
            </li>
          </ul>
          {error !== null && (
            <div className="mb-4">
              <Banner tone="error">{error}</Banner>
            </div>
          )}
          <p role="status" className="sr-only">
            {busy ? 'Working. Cognivo will relaunch or quit shortly.' : ''}
          </p>
          <div className="flex flex-wrap justify-end gap-3">
            {code === 'newer_version' && (
              <Button
                onClick={() =>
                  void run(() => ipc.recoveryQuit(), 'Cognivo could not quit. Try again.')
                }
                disabled={busy}
              >
                Quit
              </Button>
            )}
            <Button variant="destructive" onClick={() => setConfirming(true)} disabled={busy}>
              Reset database and relaunch
            </Button>
          </div>
        </Panel>
        <p className="mt-4 mb-0 text-center text-sm text-ink-muted">
          The normal interface is not shown while the database cannot be used.
        </p>
      </div>
      {confirming && (
        <ConfirmDialog
          title="Reset the database?"
          confirmLabel="Reset and relaunch"
          destructive
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={() =>
            void run(
              () => ipc.recoveryReset(),
              'The database could not be reset. Nothing was changed. Try again, or quit and reinstall.'
            )
          }
        >
          <p>
            <strong>Deleted:</strong> only the database files.
          </p>
          <p>
            <strong>Kept:</strong> consent, sources, retention setting, settings and logs.
            Claude&apos;s own history files are never touched.
          </p>
          <p>
            Cognivo relaunches. Imported data is rebuilt from Claude&apos;s files, subject to your
            retention setting.
          </p>
        </ConfirmDialog>
      )}
    </main>
  )
}
