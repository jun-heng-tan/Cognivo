import { useEffect, useId, useState } from 'react'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Panel } from '@renderer/components/ui/Panel'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { formatCount } from '@renderer/lib/format'
import { ipc } from '@renderer/data/ipc'
import type { ImportRun } from '@renderer/data/useImportRun'
import { useConsent } from '@renderer/app/providers/ConsentProvider'

const MAX_DAYS = 36500
const OPTIONS = [
  { value: 'forever', label: 'Forever' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '365 days' },
  { value: 'custom', label: 'Custom' }
] as const
type Choice = (typeof OPTIONS)[number]['value']

const INVALID_TEXT = `Enter a whole number of days from 1 to ${formatCount(MAX_DAYS)}.`
const SAVE_FAILED = 'Retention could not be saved. Nothing was changed. Try again.'

const label = (days: number | null): string => (days === null ? 'Forever' : `${days} days`)

function choiceFor(days: number | null): Choice {
  if (days === null) return 'forever'
  const hit = OPTIONS.find((o) => o.value === String(days))
  return hit ? hit.value : 'custom'
}

/** Whole days 1 to 36500, or null when the text is not valid. */
function parseCustom(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null
  const n = Number(text.trim())
  return n >= 1 && n <= MAX_DAYS ? n : null
}

type Pending =
  { kind: 'delete'; days: number; count: number } | { kind: 'longer'; days: number | null }

export interface RetentionProps {
  run: ImportRun
  /** Called after a change was saved, so the stored-data figures are read again. */
  onChanged: () => void
}

export function Retention({ run, onChanged }: RetentionProps): React.JSX.Element {
  const { granted } = useConsent()
  const [current, setCurrent] = useState<number | null | undefined>(undefined)
  const [choice, setChoice] = useState<Choice>('forever')
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [savedLonger, setSavedLonger] = useState(false)
  const [announce, setAnnounce] = useState('')
  const customId = useId()
  const errorId = useId()

  useEffect(() => {
    let stale = false
    ipc.retention
      .get()
      .then((r) => {
        if (stale) return
        setCurrent(r.days)
        setChoice(choiceFor(r.days))
        setCustom(r.days !== null && choiceFor(r.days) === 'custom' ? String(r.days) : '')
      })
      .catch(() => {
        if (!stale) setError('The current retention setting could not be loaded.')
      })
    return () => {
      stale = true
    }
  }, [])

  const customDays = choice === 'custom' ? parseCustom(custom) : null
  const customInvalid = choice === 'custom' && customDays === null
  const picked: number | null =
    choice === 'forever' ? null : choice === 'custom' ? customDays : Number(choice)
  const loaded = current !== undefined
  const unchanged = loaded && !customInvalid && picked === current
  const canSave = loaded && !customInvalid && !unchanged && !busy
  const running = run.status?.state === 'running'

  function message(code: string): string {
    if (code === 'sync_running') return 'A sync started. Try again in a moment.'
    if (code === 'invalid_days') return INVALID_TEXT
    if (code === 'confirmation_required')
      return 'This change needs confirmation. Save again to review it.'
    return SAVE_FAILED
  }

  async function save(days: number | null, confirm?: string): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const r = await ipc.retention.save(days, confirm)
      if (!r.ok) {
        setError(message(r.code))
        return false
      }
      setCurrent(days)
      setSavedLonger(r.direction === 'longer')
      // A longer period shows its own status banner; announce the other changes here.
      setAnnounce(
        r.direction === 'longer'
          ? ''
          : `Retention saved. Keeping data ${days === null ? 'forever' : `for ${days} days`}.`
      )
      onChanged()
      run.refresh() // a longer period raises the "Sync now" prompt in main
      return true
    } catch {
      setError(SAVE_FAILED)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function onSave(): Promise<void> {
    if (!canSave) return
    setBusy(true)
    setError(null)
    setSavedLonger(false)
    setAnnounce('')
    try {
      const p = await ipc.retention.preview(picked)
      if (!p.ok) {
        setError(message(p.code))
        setBusy(false)
        return
      }
      if (p.direction === 'same') {
        setBusy(false)
        return
      }
      if (p.direction === 'longer') {
        setPending({ kind: 'longer', days: picked })
        setBusy(false)
        return
      }
      if (p.sessionsToDelete > 0 && picked !== null) {
        setPending({ kind: 'delete', days: picked, count: p.sessionsToDelete })
        setBusy(false)
        return
      }
    } catch {
      setError(SAVE_FAILED)
      setBusy(false)
      return
    }
    setBusy(false)
    await save(picked)
  }

  async function onConfirm(): Promise<void> {
    if (!pending) return
    const ok =
      pending.kind === 'delete' ? await save(pending.days, 'DELETE') : await save(pending.days)
    if (ok) setPending(null)
  }

  const sessionWord = (n: number): string => (n === 1 ? 'session' : 'sessions')

  return (
    <Panel
      title="Retention"
      aside={
        <span className="m-0 text-sm text-ink-muted">Current: {loaded ? label(current) : '…'}</span>
      }
    >
      <p className="mb-3 text-sm">
        Retention works on whole sessions: a session is deleted when its last activity is older than
        the period. A session with recent activity is kept in full, including its older messages.
      </p>
      <SegmentedControl
        label="Keep data for"
        options={OPTIONS}
        value={choice}
        onChange={(v) => {
          if (busy) return
          setChoice(v)
          setError(null)
          setSavedLonger(false)
        }}
      />
      {choice === 'custom' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor={customId}>Custom number of days</label>
          <input
            id={customId}
            className="min-h-(--control-height) w-[7rem] rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={custom}
            disabled={busy}
            aria-invalid={customInvalid}
            aria-describedby={customInvalid ? errorId : undefined}
            onChange={(e) => setCustom(e.target.value)}
          />
          <span className="m-0 text-sm text-ink-muted">days</span>
        </div>
      ) : null}
      {customInvalid ? (
        <p id={errorId} className="mt-2 mb-0 text-sm text-warn">
          {INVALID_TEXT}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 [&_p]:min-w-[15rem] [&_p]:flex-1">
        <Button variant="primary" onClick={() => void onSave()} disabled={!canSave}>
          Save retention
        </Button>
      </div>
      {error !== null && !pending ? <Banner tone="error">{error}</Banner> : null}
      <p role="status" className="sr-only">
        {announce}
      </p>
      {savedLonger ? (
        <Banner
          tone="info"
          action={
            granted ? (
              <Button onClick={run.start} disabled={running}>
                Sync now
              </Button>
            ) : undefined
          }
        >
          {granted
            ? 'Retention saved. Sync now to bring back sessions inside the new period that are still in Claude’s files.'
            : 'Retention saved. Sessions inside the new period come back on the first sync after consent is granted.'}
        </Banner>
      ) : null}
      <p className="my-3 rounded-control bg-warn-soft p-3 text-on-warn-soft">
        <strong>Deletion is permanent.</strong> Claude Code may itself remove old history, so a
        deleted session may not be recoverable from Claude&apos;s files.
      </p>
      <p className="m-0 text-sm text-ink-muted">
        Retention runs after every sync, including the startup sync, and immediately when you save a
        new period. Sessions older than the cutoff are not imported again, even if they are still in
        Claude&apos;s files. Sessions without a recorded activity time are never removed.
      </p>
      <p className="mb-3 text-sm">
        <strong>
          Longer periods bring back anything still in Claude&apos;s files. Anything Claude has
          already removed cannot be recovered.
        </strong>{' '}
        Your labels and notes on deleted sessions do not come back.
      </p>
      {!granted ? (
        <p className="m-0 text-sm text-ink-muted">
          Consent is not granted. Saving a shorter period deletes immediately, and nothing enforces
          retention automatically while no sync runs. The setting shapes the next sync.
        </p>
      ) : null}
      {pending?.kind === 'delete' ? (
        <ConfirmDialog
          title={`Delete ${formatCount(pending.count)} ${sessionWord(pending.count)}?`}
          confirmLabel={`Delete ${formatCount(pending.count)} ${sessionWord(pending.count)}`}
          destructive
          typedConfirmation="DELETE"
          busy={busy}
          onConfirm={() => void onConfirm()}
          onCancel={() => setPending(null)}
        >
          <p>
            <strong>
              {formatCount(pending.count)} {sessionWord(pending.count)}
            </strong>{' '}
            with last activity older than <strong>{pending.days} days</strong> will be permanently
            deleted, with all of their messages and your labels and notes. This cannot be undone.
          </p>
          <ul className="my-[1em] list-disc pl-10">
            <li>
              Kept: sessions with activity inside the period (in full), consent, sources and logs.
            </li>
            <li>Claude&apos;s own history files are not modified or deleted.</li>
            <li>Claude Code may already have removed the original history.</li>
          </ul>
          {!granted ? (
            <p>Consent is not granted, so this deletes now and shapes the next sync.</p>
          ) : null}
          {error !== null ? <Banner tone="error">{error}</Banner> : null}
        </ConfirmDialog>
      ) : null}
      {pending?.kind === 'longer' ? (
        <ConfirmDialog
          title={`Keep data ${pending.days === null ? 'forever' : `for ${pending.days} days`}?`}
          confirmLabel="Save"
          busy={busy}
          onConfirm={() => void onConfirm()}
          onCancel={() => setPending(null)}
        >
          <p>Nothing is deleted now.</p>
          <p>
            The next sync re-imports sessions inside the new period that are still present in
            Claude&apos;s files. Anything Claude has already removed cannot be recovered.
          </p>
          {error !== null ? <Banner tone="error">{error}</Banner> : null}
        </ConfirmDialog>
      ) : null}
    </Panel>
  )
}
