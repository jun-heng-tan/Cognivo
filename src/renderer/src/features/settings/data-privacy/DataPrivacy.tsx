import { useState } from 'react'
import type { ImportRun } from '@renderer/data/useImportRun'
import { PageHeader } from '@renderer/components/layout/PageHeader'
import { Button } from '@renderer/components/ui/Button'
import { Panel } from '@renderer/components/ui/Panel'
import { ConsentDetails } from '../../consent/ConsentDetails'
import { ConsentStatus } from '../../consent/ConsentStatus'
import { useConsent } from '@renderer/app/providers/ConsentProvider'
import { DeleteDatabase } from './DeleteDatabase'
import { Retention } from './Retention'
import { RevokeConsent } from './RevokeConsent'
import { StoredData } from './StoredData'

export interface DataPrivacyProps {
  run: ImportRun
  /** Changes when a sync finishes, so the stored-data figures are read again. */
  refreshKey: number
}

/** Consent, stored data and retention. Delete database. */
export function DataPrivacy({ run, refreshKey }: DataPrivacyProps): React.JSX.Element {
  const { state, requestGrant } = useConsent()
  const [changes, setChanges] = useState(0)
  const [deleteRequest, setDeleteRequest] = useState(0)

  return (
    <>
      <PageHeader
        title="Data & privacy"
        description="What Cognivo reads and keeps, and the controls for consent, retention and deletion."
      />
      <Panel title="Consent">
        <div className="flex flex-col gap-6">
          {state ? (
            <ConsentStatus state={state} />
          ) : (
            <p className="m-0 text-sm text-ink-muted">Loading</p>
          )}
          <ConsentDetails />
        </div>
        {state && state.status !== 'granted' ? (
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={requestGrant}>
              {state.status === 'not_granted' ? 'Grant consent' : 'Re-grant consent'}
            </Button>
          </div>
        ) : null}
      </Panel>
      <StoredData
        refreshKey={refreshKey + changes}
        onDeleteNow={() => setDeleteRequest((n) => n + 1)}
      />
      <Retention run={run} onChanged={() => setChanges((n) => n + 1)} />
      <section className="flex flex-col gap-4" aria-labelledby="danger-zone-title">
        <h2 id="danger-zone-title" className="mt-2 mb-0 text-md font-bold">
          Danger zone
        </h2>
        <RevokeConsent headingLevel={3} />
        <DeleteDatabase openRequest={deleteRequest} headingLevel={3} />
      </section>
    </>
  )
}
