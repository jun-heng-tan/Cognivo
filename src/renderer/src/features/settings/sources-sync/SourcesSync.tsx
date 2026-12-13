import { useCallback, useEffect, useId, useState } from 'react'
import type { SourceInfo } from '@shared/ipc-contract'
import { PageHeader } from '@renderer/components/layout/PageHeader'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { DataTable, type DataTableColumn } from '@renderer/components/ui/DataTable'
import { Modal } from '@renderer/components/ui/Modal'
import { Panel } from '@renderer/components/ui/Panel'
import { SyncButton } from '@renderer/components/ui/SyncButton'
import { useThrottledText } from '@renderer/components/layout/useThrottledText'
import { formatCount, formatRelative } from '@renderer/lib/format'
import { ipc } from '@renderer/data/ipc'
import type { ImportRun } from '@renderer/data/useImportRun'
import { useConsent } from '@renderer/app/providers/ConsentProvider'
import { canAdd, messageFor } from '@renderer/components/domain/sourceMessages'
import { SourcePathField } from '@renderer/components/domain/SourcePathField'

export interface SourcesSyncProps {
  run: ImportRun
  /** Changes when a sync finishes, so the list (counts, last synced) is read again. */
  refreshKey: number
}

const STATUS_LABEL = {
  found: 'Found',
  no_history: 'No history yet',
  not_found: 'Not found'
} as const

const STATUS_TONE = {
  found: 'text-ok',
  no_history: 'text-ink-muted',
  not_found: 'text-warn'
} as const

type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; sources: SourceInfo[] }

export function SourcesSync({ run, refreshKey }: SourcesSyncProps): React.JSX.Element {
  const { granted, state } = useConsent()
  const { refresh } = run
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [reload, setReload] = useState(0)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<SourceInfo | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [now] = useState(() => Date.now())

  // Without consent, sources:list answers no_consent, so it is never called.
  useEffect(() => {
    if (!granted) return
    let stale = false
    ipc.sources
      .list()
      .then((r) => {
        if (stale) return
        setLoad(r.ok ? { kind: 'ready', sources: r.sources } : { kind: 'error' })
      })
      .catch(() => {
        if (!stale) setLoad({ kind: 'error' })
      })
    return () => {
      stale = true
    }
  }, [granted, refreshKey, reload])

  // Re-read the status when the page opens: "sources changed" may have been set elsewhere.
  useEffect(() => {
    if (granted) refresh()
  }, [granted, refresh])

  const changed = useCallback(() => {
    setReload((n) => n + 1)
    refresh()
  }, [refresh])

  const status = run.status
  const recalculating = status?.state === 'running' && status.job === 'recalculate'
  const running = status?.state === 'running' && !recalculating
  const progress = status?.progress
  const statusText = recalculating
    ? 'Recalculating costs…'
    : running && progress && progress.filesTotal > 0
      ? `Syncing ${progress.filesDone} of ${progress.filesTotal} files`
      : running
        ? 'Syncing…'
        : status?.lastSyncedAt
          ? `Last synced ${formatRelative(status.lastSyncedAt, now)}`
          : 'Not synced yet'

  const shownStatus = useThrottledText(statusText, 10_000)

  async function confirmRemove(): Promise<void> {
    if (!removing) return
    setRemoveBusy(true)
    setRemoveError(null)
    try {
      const r = await ipc.sources.remove(removing.id)
      // not_found means it is already gone: the list is refreshed either way.
      if (r.ok || r.code === 'not_found') {
        setRemoving(null)
        changed()
      } else {
        setRemoveError('The source could not be removed. Nothing was changed. Try again.')
      }
    } catch {
      setRemoveError('The source could not be removed. Nothing was changed. Try again.')
    }
    setRemoveBusy(false)
  }

  const columns: DataTableColumn<SourceInfo>[] = [
    {
      key: 'path',
      header: 'Source',
      render: (s) => <code className="wrap-anywhere">{s.path}</code>
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <span className={`font-semibold ${STATUS_TONE[s.status]}`}>{STATUS_LABEL[s.status]}</span>
      )
    },
    {
      key: 'files',
      header: 'Session files',
      numeric: true,
      render: (s) => (s.status === 'not_found' ? 'Not available' : formatCount(s.sessionFiles))
    },
    {
      key: 'last',
      header: 'Last synced',
      render: (s) => (s.lastSyncedAt ? formatRelative(s.lastSyncedAt, now) : 'Never')
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (s) => (
        <Button
          onClick={() => {
            setRemoveError(null)
            setRemoving(s)
          }}
        >
          Remove<span className="sr-only"> {s.path}</span>
        </Button>
      )
    }
  ]

  const sources = load.kind === 'ready' ? load.sources : []
  const showPrompt = granted && !running && status?.sourcesChangedSinceSync === true
  const noHistory = !sources.some((s) => s.sessionFiles > 0)

  return (
    <>
      <PageHeader
        title="Sources & sync"
        description="Where Cognivo finds your Claude history, and when it reads it."
        actions={
          granted ? (
            <SyncButton
              running={running}
              disabled={recalculating}
              onSync={run.start}
              statusText={shownStatus}
              statusTone={status?.state === 'done' ? 'ok' : 'neutral'}
            />
          ) : undefined
        }
      />
      {granted && showPrompt ? (
        <Banner
          tone="info"
          action={
            <Button variant="primary" onClick={run.start} data-testid="sync-prompt-sync">
              Sync now
            </Button>
          }
        >
          {noHistory ? (
            'No history found yet. Use Claude, then sync.'
          ) : (
            <>
              Sync now to read your history.{' '}
              {status?.lastSyncedAt
                ? `Last synced ${formatRelative(status.lastSyncedAt, now)}.`
                : 'Never synced.'}
            </>
          )}
        </Banner>
      ) : null}
      {granted && run.startProblem ? <Banner tone="caution">{run.startProblem}</Banner> : null}
      {!granted && state ? (
        <Banner tone="info">
          Sources and syncing are unavailable until consent is granted. Your saved sources are kept.
        </Banner>
      ) : null}
      <Panel title="How syncing works">
        <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-sm">
          <li>
            A sync runs <strong>automatically on every app start</strong> while consent is granted.
          </li>
          <li>
            <strong>Sync now</strong> runs one on demand.
          </li>
          <li>One sync runs after you set up your first source.</li>
          <li>
            Adding or removing a source never starts a sync. A running sync finishes with the
            sources it started with.
          </li>
          <li>
            There is no background sync and no pause switch. Syncing stops only when consent is
            revoked.
          </li>
          <li>
            A session that is still running has no cost yet. Its spend appears after it ends and the
            next sync reads it.
          </li>
        </ul>
      </Panel>
      {granted ? (
        <Panel
          title="Claude"
          aside={
            load.kind === 'ready' ? (
              <Button variant="primary" onClick={() => setAdding(true)}>
                Add source
              </Button>
            ) : null
          }
        >
          <p className="mb-3 text-sm text-ink-muted">
            Sources are for Claude today. Support for other AI providers are planned.
          </p>
          <p className="mb-3 text-sm text-ink-muted">
            Only .jsonl history files under a source&apos;s projects folder are read. Removing a
            source keeps its data. A session found under two sources is stored once.
          </p>
          {load.kind === 'loading' ? (
            <p className="mb-3 text-sm text-ink-muted">Loading sources…</p>
          ) : null}
          {load.kind === 'error' ? (
            <Banner
              tone="error"
              action={<Button onClick={() => setReload((n) => n + 1)}>Try again</Button>}
            >
              The sources could not be loaded.
            </Banner>
          ) : null}
          {load.kind === 'ready' && sources.length === 0 ? (
            <Banner tone="info">
              No sources yet. Add your Claude folder (the .claude folder) so Cognivo has history to
              read. Nothing is synced until you add one.
            </Banner>
          ) : null}
          {sources.length > 0 ? (
            <DataTable
              caption="Claude sources"
              columns={columns}
              rows={sources}
              getRowKey={(s) => s.id}
            />
          ) : null}
        </Panel>
      ) : null}
      {adding ? <AddSource onClose={() => setAdding(false)} onAdded={changed} /> : null}
      {removing ? (
        <ConfirmDialog
          title="Remove this source?"
          confirmLabel="Remove source"
          destructive
          busy={removeBusy}
          onConfirm={() => void confirmRemove()}
          onCancel={() => setRemoving(null)}
        >
          <p>
            <code className="wrap-anywhere">{removing.path}</code>
          </p>
          <p>
            Removing this source does not delete its stored data. Sessions already imported stay in
            Cognivo until you delete them or retention removes them.
          </p>
          {removeError !== null ? <Banner tone="error">{removeError}</Banner> : null}
        </ConfirmDialog>
      ) : null}
    </>
  )
}

function AddSource({
  onClose,
  onAdded
}: {
  onClose: () => void
  onAdded: () => void
}): React.JSX.Element {
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [defaultPath, setDefaultPath] = useState('')

  useEffect(() => {
    let stale = false
    ipc.sources
      .default()
      .then((d) => {
        if (!stale) setDefaultPath(d.path)
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [])

  async function browse(): Promise<void> {
    try {
      const r = await ipc.sources.browse()
      if (r.path) setPath(r.path)
    } catch {
      setError('The folder picker could not be opened. Type the path instead.')
    }
  }

  async function add(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const r = await ipc.sources.add(path)
      if (r.ok) {
        onAdded()
        onClose()
        return
      }
      setError(
        r.code === 'invalid_input'
          ? 'That path could not be added. Check it and try again.'
          : messageFor(r.code)
      )
    } catch {
      setError('The source could not be added. Nothing was changed. Try again.')
    }
    setBusy(false)
  }

  const formId = useId()

  return (
    <Modal
      title="Add source"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={busy || !canAdd(path)}>
            Add
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-3"
        aria-label="Add source"
        onSubmit={(e) => {
          e.preventDefault()
          if (canAdd(path) && !busy) void add()
        }}
      >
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
          hint="Enter your .claude folder. Cognivo reads its projects subfolder. Adding a source does not start a sync."
        />
        {error !== null ? <Banner tone="error">{error}</Banner> : null}
      </form>
    </Modal>
  )
}
