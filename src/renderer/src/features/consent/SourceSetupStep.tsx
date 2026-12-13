import { useEffect, useState } from 'react'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { ipc } from '../../data/ipc'
import { SourcePathField } from '@renderer/components/domain/SourcePathField'
import { canAdd, messageFor } from '@renderer/components/domain/sourceMessages'

export interface SourceSetupStepProps {
  /** The sources were saved and one sync was started (or the setup was already done). */
  onFinish: () => void
}

/**
 * Step 2 of the consent pop-up for first-time users. Cannot be dismissed:
 * consent is already granted, and Continue saves the source and starts the first sync.
 */
export function SourceSetupStep({ onFinish }: SourceSetupStepProps): React.JSX.Element {
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [defaultPath, setDefaultPath] = useState('')

  useEffect(() => {
    let stale = false
    ipc.sources
      .default()
      .then((d) => {
        if (stale) return
        setDefaultPath(d.path)
        setPath((cur) => (cur === '' ? d.path : cur))
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [])

  async function browse(): Promise<void> {
    try {
      const r = await ipc.sources.browse()
      if (r.path) {
        setPath(r.path)
        setError(null)
      }
    } catch {
      setError('The folder picker could not be opened. Type the path instead.')
    }
  }

  async function submit(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const r = await ipc.sources.completeSetup(path)
      if (r.ok || r.code === 'already_setup') {
        onFinish()
        return
      }
      setError(
        r.code === 'invalid_input' || r.code === 'no_consent'
          ? 'Setup could not be saved. Check the folder and choose Continue to try again.'
          : messageFor(r.code)
      )
    } catch {
      setError('Setup could not be saved. Nothing was changed. Choose Continue to try again.')
    }
    setBusy(false)
  }

  return (
    <Modal
      key="setup"
      title="Where is your Claude history?"
      dismissible={false}
      describedBy="setup-intro"
      footer={
        <Button variant="primary" disabled={busy || !canAdd(path)} onClick={() => void submit()}>
          Continue
        </Button>
      }
    >
      <p className="mb-2 text-sm font-semibold text-accent">
        Step 2 of 2 · Choose your Claude folder
      </p>
      <p id="setup-intro" className="mb-4 text-sm text-ink-muted">
        Sources are for Claude. Support for other AI providers is planned. Enter your .claude
        folder. Cognivo reads its projects subfolder.
      </p>
      <SourcePathField
        label="Claude folder"
        value={path}
        onChange={(v) => {
          setPath(v)
          setError(null)
        }}
        onBrowse={() => void browse()}
        placeholder={defaultPath}
        disabled={busy}
        hint="Prefilled from CLAUDE_CONFIG_DIR if set, otherwise ~/.claude. Choosing Continue starts reading your history now. This may take a few minutes, and you can leave the page while it runs. You can add more sources later in Sources & sync."
      />
      {error !== null ? <Banner tone="error">{error}</Banner> : null}
    </Modal>
  )
}
