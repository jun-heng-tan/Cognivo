import { useEffect, useId, useRef, useState } from 'react'
import type { LabelKind, LabelOption } from '@shared/ipc-contract'
import { LABEL_KINDS, LABEL_LIMITS } from '@shared/ipc-contract'
import { PageHeader } from '@renderer/components/layout/PageHeader'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Panel } from '@renderer/components/ui/Panel'
import { TabPanel, Tabs } from '@renderer/components/ui/Tabs'
import { Toast, type ToastMessage } from '@renderer/components/ui/Toast'
import { findName, normalizeName } from '@renderer/components/domain/name-menu'
import { ipc } from '@renderer/data/ipc'
import { KIND_TEXT, sessionsText } from '@renderer/components/domain/label-kinds'
import { useLabels } from '@renderer/data/useLabels'
import { useConsent } from '@renderer/app/providers/ConsentProvider'
import { LabelTable } from './LabelTable'

export interface LabelsProps {
  /** Bumped by the caller when a sync finishes. */
  refreshKey: number
  /** A name was renamed, or deleted (`to` is null). */
  onLabelChange?: (kind: LabelKind, from: string, to: string | null) => void
}

const BUSY = 'Cognivo is busy syncing. Nothing was changed. Try again.'
const FAILED = 'The change could not be saved. Nothing was changed. Try again.'
const CONSENT = 'Consent is not granted, so nothing was changed.'
const taken = (kind: LabelKind, name: string): string =>
  `A ${KIND_TEXT[kind].one} named “${name}” already exists. Names cannot be merged.`

/** Settings → Labels: add, rename and delete the names used on sessions (spec §5.1). */
export function Labels({ refreshKey, onLabelChange }: LabelsProps): React.JSX.Element {
  const { granted, refresh } = useConsent()
  const { data, failed, noConsent, reload } = useLabels(refreshKey, granted)
  const addId = useId()
  const [kind, setKind] = useState<LabelKind>('project')
  const [adding, setAdding] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<LabelOption | null>(null)
  const [countChanged, setCountChanged] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)

  // Ending a rename removes the focused field: focus goes to the row's Rename button once it is there.
  const focusName = useRef<string | null>(null)
  useEffect(() => {
    if (focusName.current === null) return
    const button = [...document.querySelectorAll<HTMLButtonElement>('button[data-rename]')].find(
      (b) => b.dataset.rename === focusName.current
    )
    if (!button || button.disabled) return
    button.focus()
    focusName.current = null
  })

  useEffect(() => {
    if (noConsent) void refresh()
  }, [noConsent, refresh])

  const header = (
    <PageHeader title="Labels" description="Add, rename or delete the names you use on sessions." />
  )
  if (!granted) return header

  const K = KIND_TEXT[kind]
  const rows = data?.[kind] ?? []

  /** Runs one change; a thrown error becomes a message. Every outcome reloads the names. */
  async function run<R>(
    action: () => Promise<R>,
    fail: (message: string) => void
  ): Promise<R | null> {
    setBusy(true)
    setPageError(null)
    try {
      return await action()
    } catch {
      fail(FAILED)
      return null
    } finally {
      setBusy(false)
      reload()
    }
  }

  async function add(): Promise<void> {
    const name = normalizeName(adding)
    const hit = findName(rows, name)
    if (name === '') return setAddError('Enter a name.')
    if (hit) return setAddError(taken(kind, hit.name))
    setAddError(null)
    const r = await run(() => ipc.labels.add({ kind, name }), setAddError)
    if (!r) return
    if (r.ok) {
      setAdding('')
      setToast({
        title: `Added ${K.one} “${r.name}”`,
        detail: 'No session uses it yet. It stays until you delete it.'
      })
    } else
      setAddError(r.error === 'exists' ? taken(kind, name) : r.error === 'busy' ? BUSY : CONSENT)
  }

  function endRename(name: string): void {
    focusName.current = name
    setEditing(null)
  }

  async function rename(from: string, value: string): Promise<void> {
    const to = normalizeName(value)
    const hit = findName(rows, to)
    if (to === '') return setRenameError('Enter a name.')
    if (hit && hit.name !== from) return setRenameError(taken(kind, hit.name))
    if (to === from) return endRename(from)
    setRenameError(null)
    const r = await run(() => ipc.labels.rename({ kind, from, to }), setRenameError)
    if (!r) return
    if (r.ok) {
      endRename(r.name)
      onLabelChange?.(kind, from, r.name)
      setToast({
        title: `Renamed ${K.one} “${from}” to “${r.name}”`,
        detail: `Applied to ${sessionsText(r.sessions)}.`
      })
    } else if (r.error === 'not_found') {
      setEditing(null)
      setPageError(`The ${K.one} “${from}” no longer exists.`)
    } else
      setRenameError(r.error === 'exists' ? taken(kind, to) : r.error === 'busy' ? BUSY : CONSENT)
  }

  async function remove(row: LabelOption): Promise<void> {
    const r = await run(
      () => ipc.labels.delete({ kind, name: row.name, sessions: row.sessions }),
      setPageError
    )
    if (r && !r.ok && r.error === 'changed') {
      setDeleting({ ...row, sessions: r.sessions })
      setCountChanged(true)
      return
    }
    setDeleting(null)
    if (!r) return
    if (r.ok) {
      onLabelChange?.(kind, row.name, null)
      setToast({
        title: `Deleted ${K.one} “${row.name}”`,
        ...(r.sessions > 0 ? { detail: `Removed from ${sessionsText(r.sessions)}.` } : {})
      })
    } else if (r.error === 'in_use')
      setPageError(
        `The project “${row.name}” is used by ${sessionsText(r.sessions)}. Move its sessions first.`
      )
    else if (r.error === 'not_found') setPageError(`The ${K.one} “${row.name}” no longer exists.`)
    else setPageError(r.error === 'busy' ? BUSY : CONSENT)
  }

  if (!data)
    return (
      <>
        {header}
        {failed ? (
          <Banner tone="error" action={<Button onClick={reload}>Try again</Button>}>
            The labels could not be loaded. Choose Try again.
          </Banner>
        ) : (
          <p className="m-0 text-ink-muted" aria-busy="true">
            Loading your labels
          </p>
        )}
      </>
    )

  return (
    <>
      {header}
      {pageError ? <Banner tone="error">{pageError}</Banner> : null}
      {failed ? (
        <Banner tone="error" action={<Button onClick={reload}>Try again</Button>}>
          The latest labels could not be loaded. Choose Try again.
        </Banner>
      ) : null}
      <div>
        <Tabs
          label="Label kinds"
          idBase="labels"
          tabs={LABEL_KINDS.map((k) => ({
            id: k,
            label: KIND_TEXT[k].plural,
            count: data[k].length
          }))}
          value={kind}
          onChange={(k) => {
            setKind(k)
            setAdding('')
            setAddError(null)
            setEditing(null)
            setRenameError(null)
            setPageError(null)
          }}
        />
        <TabPanel idBase="labels" id={kind}>
          <Panel>
            <form
              className="mb-4 flex flex-col gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (!busy) void add()
              }}
            >
              <label htmlFor={addId} className="text-sm font-semibold">
                New {K.one}
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={addId}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={LABEL_LIMITS.name}
                  placeholder="Name"
                  aria-invalid={addError ? true : undefined}
                  aria-describedby={addError ? `${addId}-error` : undefined}
                  className="min-h-(--control-height) min-w-[200px] flex-1 rounded-control border border-control-border bg-panel px-3 py-2 text-ink aria-invalid:border-bad"
                  value={adding}
                  onChange={(e) => {
                    setAdding(e.target.value)
                    setAddError(null)
                  }}
                />
                <Button type="submit" variant="primary" disabled={busy}>
                  Add {K.one}
                </Button>
              </div>
              {addError ? (
                <p
                  id={`${addId}-error`}
                  role="alert"
                  className="m-0 text-xs font-semibold text-bad"
                >
                  {addError}
                </p>
              ) : null}
            </form>
            {rows.length === 0 ? (
              <p className="m-0 text-ink-muted">
                No {K.plural.toLowerCase()} yet. Add one above, or type one when labelling a
                session.
              </p>
            ) : (
              <LabelTable
                kind={kind}
                rows={rows}
                editing={editing}
                renameError={renameError}
                busy={busy}
                onEdit={(name) => {
                  setRenameError(null)
                  if (name === null && editing !== null) endRename(editing)
                  else setEditing(name)
                }}
                onRename={(from, to) => void rename(from, to)}
                onDelete={(row) => {
                  setCountChanged(false)
                  setDeleting(row)
                }}
              />
            )}
          </Panel>
        </TabPanel>
      </div>
      <p className="m-0 text-sm text-ink-muted">
        A rename applies to every session using the name. Names you add stay until you delete them,
        even when no session uses them. Two names cannot be merged.
      </p>
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${K.one} “${deleting.name}”?`}
          confirmLabel={`Delete ${K.one}`}
          destructive
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void remove(deleting)}
        >
          {countChanged ? (
            <p role="alert" className="mt-0 font-semibold">
              The number of sessions changed while this was open. Nothing was deleted yet.
            </p>
          ) : null}
          <p className="m-0">
            {deleting.sessions > 0
              ? `It will be removed from ${sessionsText(deleting.sessions)}. The sessions themselves are kept.`
              : 'No session uses it.'}
          </p>
        </ConfirmDialog>
      ) : null}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </>
  )
}
