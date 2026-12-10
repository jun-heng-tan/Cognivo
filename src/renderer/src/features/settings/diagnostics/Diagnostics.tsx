import { useEffect, useState } from 'react'
import type { DiagnosticsInfo } from '../../../../../shared/ipc-contract'
import { PageHeader } from '../../../components/layout/PageHeader'
import { Banner } from '../../../components/ui/Banner'
import { Button } from '../../../components/ui/Button'
import { Panel } from '../../../components/ui/Panel'
import { ipc } from '../../../lib/ipc'

export function Diagnostics(): React.JSX.Element {
  const [info, setInfo] = useState<DiagnosticsInfo | null>(null)
  const [failed, setFailed] = useState(false)
  const [revealFailed, setRevealFailed] = useState(false)

  useEffect(() => {
    ipc.diagnostics
      .info()
      .then(setInfo)
      .catch(() => setFailed(true))
  }, [])

  async function reveal(): Promise<void> {
    setRevealFailed(false)
    try {
      await ipc.diagnostics.reveal()
    } catch {
      setRevealFailed(true)
    }
  }

  return (
    <>
      <PageHeader
        title="Diagnostics"
        description="Logs and version information for troubleshooting. Always available, whatever the consent state."
      />
      {failed ? <Banner tone="error">Diagnostics could not be loaded.</Banner> : null}
      {revealFailed ? <Banner tone="error">The log folder could not be opened.</Banner> : null}
      <Panel title="Logs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[12rem] flex-1 wrap-anywhere">
            <span id="log-folder-label" className="block text-sm text-ink-muted">
              Log folder
            </span>
            <code aria-labelledby="log-folder-label">{info?.logFolder ?? 'Loading'}</code>
          </div>
          <Button onClick={() => void reveal()} disabled={!info}>
            Reveal in Finder
          </Button>
        </div>
      </Panel>
      <Panel title="Version information">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-5 gap-y-2 text-sm">
          <dt>App version</dt>
          <dd>
            <code>{info?.appVersion ?? 'Loading'}</code>
          </dd>
          <dt>Database schema version</dt>
          <dd>
            <code>{info ? (info.dbSchemaVersion ?? 'Unavailable') : 'Loading'}</code>
          </dd>
        </dl>
      </Panel>
    </>
  )
}
