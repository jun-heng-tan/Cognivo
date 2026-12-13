import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { BulkUpdateDone, LabelKind, LabelSummary, SessionCard } from '@shared/ipc-contract'
import { LABEL_LIMITS } from '@shared/ipc-contract'
import { useLeaveGuard, useUnsavedGuard } from '@renderer/app/providers/LeaveGuard'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { Combobox } from '@renderer/components/domain/Combobox'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Modal } from '@renderer/components/ui/Modal'
import { TokenInput } from '@renderer/components/domain/TokenInput'
import { ipc } from '@renderer/data/ipc'
import { KIND_TEXT, sessionsText, toOptions } from '@renderer/components/domain/label-kinds'
import { useLabels } from '@renderer/data/useLabels'
import { namesInSelection, reviewLines, stagedSummary } from './review'
import { BULK_KINDS, isStaged, toBulkEdit, useBulkDraft, type BulkDraftState } from './useBulkDraft'

const STAGED = 'You have staged changes that are not saved.'
const FAILED = 'The sessions could not be updated. Nothing was changed. Choose Update again.'
const ERRORS = {
  busy: 'Cognivo is busy syncing. Nothing was changed. Choose Update again.',
  not_found:
    'A selected session is no longer stored, so nothing was changed. Close this and select again.',
  too_many: `A session would have more than ${LABEL_LIMITS.listItems} tags or task types, so nothing was changed.`,
  no_consent: FAILED
} as const

export interface BulkEditDialogProps {
  /** The selected sessions, as they were when the dialog opened. */
  cards: readonly SessionCard[]
  onClose: () => void
  onSaved: (done: BulkUpdateDone) => void
  onNoConsent?: () => void
}

/** Labels of several sessions at once (spec §6.3). Choices are only staged until Update is confirmed. */
export function BulkEditDialog({
  cards,
  onClose,
  onSaved,
  onNoConsent
}: BulkEditDialogProps): React.JSX.Element {
  const form = useBulkDraft()
  const { draft, staged } = form
  const { data: names, failed, noConsent, reload } = useLabels(0)
  const { requestLeave } = useLeaveGuard()
  const [kind, setKind] = useState<LabelKind>('tag')
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const base = useId()
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  useUnsavedGuard(staged.length > 0, form.discard, STAGED)

  useEffect(() => {
    if (noConsent) onNoConsent?.()
  }, [noConsent, onNoConsent])

  // The fields appear once the names load, after the dialog took focus: start on the first one.
  const ready = names !== null
  useEffect(() => {
    if (ready) tabs.current[0]?.focus()
  }, [ready])

  const count = sessionsText(cards.length)
  const close = (): void => requestLeave(onClose)

  async function save(): Promise<void> {
    setSaving(true)
    setError(null)
    try {
      const r = await ipc.sessions.bulkUpdate(
        toBulkEdit(
          cards.map((c) => c.sessionId),
          draft
        )
      )
      if (r.ok) {
        onSaved(r.data)
        return
      }
      setError(ERRORS[r.error])
      if (r.error === 'no_consent') onNoConsent?.()
    } catch {
      setError(FAILED)
    }
    setSaving(false)
    setConfirming(false)
  }

  function onTabKey(e: KeyboardEvent, i: number): void {
    const last = BULK_KINDS.length - 1
    const next =
      e.key === 'ArrowDown'
        ? (i + 1) % (last + 1)
        : e.key === 'ArrowUp'
          ? (i + last) % (last + 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null
    if (next === null) return
    e.preventDefault()
    setKind(BULK_KINDS[next]!)
    tabs.current[next]?.focus()
  }

  return (
    <>
      <Modal
        title={`Edit labels for ${count}`}
        size="xwide"
        dismissible={!saving}
        describedBy={`${base}-intro`}
        onClose={close}
        footer={
          <>
            <p
              className="m-0 mr-auto self-center text-sm text-ink-muted"
              aria-live="polite"
              data-testid="bulk-status"
            >
              {staged.length > 0
                ? `${staged.length} ${staged.length === 1 ? 'field' : 'fields'} edited. Not saved yet.`
                : 'No changes yet'}
            </p>
            <Button onClick={close}>Cancel</Button>
            <Button
              disabled={staged.length === 0}
              onClick={() => {
                form.discard()
                setError(null)
              }}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              disabled={staged.length === 0 || !names}
              onClick={() => setConfirming(true)}
            >
              Update
            </Button>
          </>
        }
      >
        <p id={`${base}-intro`} className="mt-0 mb-4 text-sm text-ink-muted">
          Choosing a value only stages it. Nothing is saved until you press Update.
        </p>
        {error ? (
          <div className="mb-4">
            <Banner tone="error">{error}</Banner>
          </div>
        ) : null}
        {names ? (
          <div className="grid min-h-[26rem] grid-cols-[220px_minmax(0,1fr)] gap-5 max-[700px]:grid-cols-1">
            <div>
              <div
                role="tablist"
                aria-label="Fields"
                aria-orientation="vertical"
                className="flex flex-col gap-1"
              >
                {BULK_KINDS.map((k, i) => {
                  const on = k === kind
                  return (
                    <button
                      key={k}
                      ref={(el) => {
                        tabs.current[i] = el
                      }}
                      type="button"
                      role="tab"
                      id={`${base}-tab-${k}`}
                      aria-controls={`${base}-panel`}
                      aria-selected={on}
                      tabIndex={on ? 0 : -1}
                      className={`cursor-pointer rounded-control border border-l-3 px-3 py-2 text-left ${
                        on ? 'border-accent bg-accent-soft' : 'border-transparent'
                      } ${isStaged(draft, k) ? 'border-l-warn' : ''}`}
                      onClick={() => setKind(k)}
                      onKeyDown={(e) => onTabKey(e, i)}
                    >
                      <span className="block font-semibold">{KIND_TEXT[k].plural}</span>
                      <span className="block text-xs wrap-anywhere text-ink-muted">
                        {stagedSummary(draft, k)}
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="mt-3 mb-0 px-3 text-xs text-ink-muted">
                Rating is not available in bulk. Rate each session from its own page.
              </p>
            </div>
            <div
              key={kind}
              role="tabpanel"
              id={`${base}-panel`}
              aria-labelledby={`${base}-tab-${kind}`}
              className="flex flex-col gap-4"
            >
              {kind === 'tag' || kind === 'taskType' ? (
                <NamesEditor kind={kind} form={form} cards={cards} names={names} />
              ) : (
                <OneEditor kind={kind} form={form} cards={cards} names={names} />
              )}
            </div>
          </div>
        ) : failed ? (
          <Banner tone="error" action={<Button onClick={reload}>Try again</Button>}>
            The labels could not be loaded. Choose Try again.
          </Banner>
        ) : (
          <p className="m-0 text-ink-muted" aria-busy="true">
            Loading your labels
          </p>
        )}
      </Modal>
      {confirming && names ? (
        <ConfirmDialog
          title={`Update ${count}?`}
          cancelLabel="Back"
          confirmLabel={saving ? 'Updating…' : `Update ${count}`}
          busy={saving}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void save()}
        >
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {reviewLines(draft, cards, names).map((l) => (
              <li key={`${l.kind}:${l.change}`} className="rounded-control border border-rule p-3">
                <b className="block wrap-anywhere">{l.change}</b>
                <span className="block text-sm text-ink-muted">{l.effect}</span>
                {l.isNew ? (
                  <span className="block text-sm font-semibold text-on-violet-soft">
                    New {KIND_TEXT[l.kind].one}, created on Update
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-3 mb-0 text-sm text-ink-muted">
            All sessions change together, or none do.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  )
}

interface EditorProps<K extends LabelKind> {
  kind: K
  form: BulkDraftState
  cards: readonly SessionCard[]
  names: LabelSummary
}

function NamesEditor({
  kind,
  form,
  cards,
  names
}: EditorProps<'tag' | 'taskType'>): React.JSX.Element {
  const id = useId()
  const { one, plural } = KIND_TEXT[kind]
  const many = plural.toLowerCase()
  const here = namesInSelection(cards, kind)
  return (
    <>
      <p className="m-0 text-sm text-ink-muted">
        Add or remove. Other {many} on each session are kept.
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-add`} className="text-sm font-semibold">
          Add {many}
        </label>
        <TokenInput
          id={`${id}-add`}
          kind={one}
          values={form.draft[kind].add}
          options={toOptions(names[kind])}
          placeholder={`Add ${one}`}
          maxLength={LABEL_LIMITS.name}
          chosenLabel={`${plural} to add`}
          removeLabel={(n) => `Do not add ${n}`}
          onChange={(v) => form.setNames(kind, 'add', v)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-remove`} className="text-sm font-semibold">
          Remove {many}
        </label>
        <TokenInput
          id={`${id}-remove`}
          kind={one}
          values={form.draft[kind].remove}
          options={here.map((h) => ({
            name: h.name,
            detail: `on ${h.count} of ${cards.length} selected`
          }))}
          placeholder={here.length > 0 ? `Remove ${one}` : `The selected sessions have no ${many}`}
          maxLength={LABEL_LIMITS.name}
          allowCreate={false}
          emptyText={`No other ${many} on the selected sessions.`}
          chosenLabel={`${plural} to remove`}
          removeLabel={(n) => `Do not remove ${n}`}
          onChange={(v) => form.setNames(kind, 'remove', v)}
        />
      </div>
    </>
  )
}

function OneEditor({
  kind,
  form,
  cards,
  names
}: EditorProps<'task' | 'project'>): React.JSX.Element {
  const id = useId()
  const { one } = KIND_TEXT[kind]
  const today = namesInSelection(cards, kind)
  const without = cards.length - today.reduce((n, t) => n + t.count, 0)
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-semibold">
          Set {one} to
        </label>
        <Combobox
          id={id}
          kind={one}
          value={form.draft[kind]}
          options={toOptions(names[kind])}
          placeholder={kind === 'task' ? 'Choose or type a task' : 'Choose or create a project'}
          maxLength={LABEL_LIMITS.name}
          describedBy={`${id}-hint`}
          onChange={(v) => form.setOne(kind, v)}
        />
        <p id={`${id}-hint`} className="m-0 text-xs text-ink-muted">
          {kind === 'task'
            ? 'One per session. This replaces the current task on every selected session. Leave empty for no change.'
            : 'This replaces the project on every selected session. Later sessions from the same folder keep the folder’s default. Leave empty for no change.'}
        </p>
      </div>
      <div>
        <p className="mt-0 mb-1 text-sm font-semibold">Today across the selection</p>
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-sm">
          {today.map((t) => (
            <li key={t.name} className="rounded-pill border border-rule px-2.5 py-0.5">
              {t.name} · {t.count}
            </li>
          ))}
          {without > 0 ? (
            <li className="rounded-pill border border-rule px-2.5 py-0.5 text-ink-muted">
              none · {without}
            </li>
          ) : null}
        </ul>
      </div>
    </>
  )
}
