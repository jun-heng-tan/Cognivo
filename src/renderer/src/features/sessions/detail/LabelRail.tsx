import { useId, type ReactNode } from 'react'
import type { SessionDetail } from '@shared/ipc-contract'
import { LABEL_LIMITS } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/Button'
import { Combobox } from '@renderer/components/domain/Combobox'
import { RatingButtons } from '@renderer/components/domain/RatingButtons'
import { TokenInput } from '@renderer/components/domain/TokenInput'
import { toOptions } from '@renderer/components/domain/label-kinds'
import { sessionTitle } from '../SessionCard'
import type { DraftKey, LabelDraft } from './useLabelDraft'

const TEXT_INPUT =
  'min-h-(--control-height) w-full rounded-control border border-control-border bg-panel px-3 py-2 text-ink'

function Field({
  id,
  label,
  edited,
  hint,
  hintId,
  error,
  children
}: {
  id?: string
  label: string
  edited: boolean
  hint?: ReactNode
  hintId?: string
  error?: string | null
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      data-edited={edited || undefined}
      className={`flex flex-col gap-1.5 border-l-3 pl-3 ${edited ? 'border-warn' : 'border-transparent'}`}
    >
      <div className="flex items-baseline justify-between gap-2">
        {id ? (
          <label htmlFor={id} className="text-sm font-semibold">
            {label}
          </label>
        ) : (
          <span className="text-sm font-semibold">{label}</span>
        )}
        {edited ? (
          <span className="rounded-small bg-warn-soft px-1.5 text-2xs font-semibold text-on-warn-soft">
            Edited
          </span>
        ) : null}
      </div>
      {children}
      {hint ? (
        <p id={hintId} className="m-0 text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-xs font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export interface LabelRailProps {
  detail: SessionDetail
  form: LabelDraft
  saving: boolean
  /** Shown when the last Update failed; the edits are kept. */
  error: string | null
  /** Local time of the last successful Update in this visit. */
  savedAt: string | null
  onUpdate: () => void
  onDiscard: () => void
}

/** "Your labels": every field the user can set, saved together by one Update (spec §5, §7). */
export function LabelRail({
  detail,
  form,
  saving,
  error,
  savedAt,
  onUpdate,
  onDiscard
}: LabelRailProps): React.JSX.Element {
  const base = useId()
  const id = (k: DraftKey): string => `${base}-${k}`
  const hint = (k: DraftKey): string => `${base}-${k}-hint`
  const { draft, dirty, problem, set } = form
  const edited = (k: DraftKey): boolean => dirty.includes(k)
  const count = dirty.length
  const updateDisabled = count === 0 || problem !== null || saving

  return (
    <aside
      aria-label="Your labels for this session"
      className="sticky top-4 flex max-h-[calc(100vh-32px)] flex-col overflow-hidden rounded-panel border border-rule bg-panel max-[1100px]:static max-[1100px]:max-h-none"
    >
      <div className="border-b border-rule px-4 pt-3.5 pb-2.5">
        <h2 className="m-0 text-md font-bold">Your labels</h2>
        <p className="m-0 text-xs text-ink-muted">
          Saved only in Cognivo. Claude’s files are never changed.
        </p>
      </div>
      <div className="flex flex-col gap-4 overflow-y-auto px-4 py-3.5">
        <Field id={id('title')} label="Title" edited={edited('title')}>
          <input
            id={id('title')}
            className={TEXT_INPUT}
            maxLength={LABEL_LIMITS.title}
            placeholder={sessionTitle({ title: detail.importedTitle, startedAt: detail.startedAt })}
            value={draft.title}
            onChange={(e) => set('title', e.target.value)}
          />
        </Field>
        <Field
          id={id('project')}
          label="Project"
          edited={edited('project')}
          hintId={hint('project')}
          hint={
            <>
              Default is the folder name <code>{detail.defaultProject}</code>. Changing it affects
              this session only. Type a new name to create a project.
            </>
          }
          error={problem}
        >
          <Combobox
            id={id('project')}
            kind="project"
            value={draft.project}
            options={toOptions(detail.options.projects)}
            placeholder="Choose or create a project"
            maxLength={LABEL_LIMITS.name}
            invalid={problem !== null}
            describedBy={hint('project')}
            onChange={(v) => set('project', v)}
          />
        </Field>
        <Field
          id={id('taskTypes')}
          label="Task types"
          edited={edited('taskTypes')}
          hintId={hint('taskTypes')}
          hint="Never set automatically. Type a name and press Enter to create it."
        >
          <TokenInput
            id={id('taskTypes')}
            kind="task type"
            values={draft.taskTypes}
            options={toOptions(detail.options.taskTypes)}
            placeholder="Add task type"
            maxLength={LABEL_LIMITS.name}
            describedBy={hint('taskTypes')}
            onChange={(v) => set('taskTypes', v)}
          />
        </Field>
        <Field
          id={id('task')}
          label="Task"
          edited={edited('task')}
          hintId={hint('task')}
          hint="One per session, for example a ticket ID. Type a new one to create it."
        >
          <Combobox
            id={id('task')}
            kind="task"
            value={draft.task}
            options={toOptions(detail.options.tasks)}
            placeholder="None. Type to add a task"
            maxLength={LABEL_LIMITS.name}
            describedBy={hint('task')}
            onChange={(v) => set('task', v)}
          />
        </Field>
        <Field
          id={id('tags')}
          label="Tags"
          edited={edited('tags')}
          hintId={hint('tags')}
          hint="Free-form. Press Enter or a comma to add. New tags are created when you update."
        >
          <TokenInput
            id={id('tags')}
            kind="tag"
            values={draft.tags}
            options={toOptions(detail.options.tags)}
            placeholder="Add tag"
            maxLength={LABEL_LIMITS.name}
            describedBy={hint('tags')}
            onChange={(v) => set('tags', v)}
          />
        </Field>
        <Field
          label="Rating"
          edited={edited('rating')}
          hintId={hint('rating')}
          hint={
            draft.rating === null
              ? 'Not rated. A session is never shown as 0.'
              : `Rated ${draft.rating} of 5.`
          }
        >
          <RatingButtons
            value={draft.rating}
            describedBy={hint('rating')}
            onChange={(v) => set('rating', v)}
          />
        </Field>
        <Field
          id={id('note')}
          label="Rating note"
          edited={edited('note')}
          hintId={hint('note')}
          hint="Optional. Saved only in Cognivo."
        >
          <textarea
            id={id('note')}
            className={`${TEXT_INPUT} min-h-20 resize-y`}
            maxLength={LABEL_LIMITS.note}
            placeholder="Why this rating? (optional)"
            aria-describedby={hint('note')}
            value={draft.note}
            onChange={(e) => set('note', e.target.value)}
          />
        </Field>
      </div>
      <div className="flex flex-col gap-2.5 border-t border-rule bg-panel px-4 py-3">
        {error ? (
          <p role="alert" className="m-0 text-sm font-semibold text-bad">
            {error}
          </p>
        ) : null}
        <p className="m-0 text-sm" aria-live="polite">
          {count > 0 ? (
            <b>
              <span
                aria-hidden="true"
                className="mr-1.5 inline-block size-2 rounded-pill bg-warn"
              />
              {count} {count === 1 ? 'field' : 'fields'} edited
            </b>
          ) : (
            <span className="text-ink-muted">
              {savedAt ? `All changes saved at ${savedAt}` : 'No changes'}
            </span>
          )}
        </p>
        <div className="flex gap-2 [&>*:first-child]:flex-1">
          <Button
            variant="primary"
            disabled={updateDisabled}
            aria-busy={saving}
            title={problem ?? (count === 0 ? 'Nothing to update' : undefined)}
            onClick={onUpdate}
          >
            {saving ? 'Updating…' : 'Update'}
          </Button>
          <Button disabled={count === 0 || saving} onClick={onDiscard}>
            Discard
          </Button>
        </div>
      </div>
    </aside>
  )
}
