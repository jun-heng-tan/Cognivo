import { useEffect, useRef, useState } from 'react'
import type { SessionDetail as Detail } from '@shared/ipc-contract'
import { useLeaveGuard, useUnsavedGuard } from '@renderer/app/providers/LeaveGuard'
import { BackButton } from '@renderer/components/ui/BackButton'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { TabPanel, Tabs } from '@renderer/components/ui/Tabs'
import { normalizeName } from '@renderer/components/domain/name-menu'
import { formatDateTime, formatDuration } from '@renderer/lib/format'
import { ipc } from '@renderer/data/ipc'
import { sessionTitle } from '../SessionCard'
import type { CallFilters, DetailTab } from '../useSessionsState'
import { LabelRail } from './LabelRail'
import { OverviewTab } from './OverviewTab'
import { toUpdate, useLabelDraft } from './useLabelDraft'
import { TurnsTab, type TurnsState } from './turns/TurnsTab'
import { useSessionDetail } from './useSessionDetail'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'turns', label: 'Turns' }
] as const

const UPDATE_FAILED = 'The session could not be updated. Your edits are kept. Choose Update again.'

export interface SessionDetailProps {
  sessionId: string
  /** Bumped when a sync finishes. Figures refresh; the edits in the rail are kept. */
  refreshKey: number
  tab: DetailTab
  onTab: (tab: DetailTab) => void
  /** The Turns tab's view, call filters and sort; the shell keeps them across sessions. */
  turns: TurnsState
  /** Opens the Calls view with these filters (from Spent on errors). */
  onShowCalls: (filters: Partial<Omit<CallFilters, 'tools'>>) => void
  /** Returns to the list. Called only once leaving is allowed. */
  onBack: () => void
  /** Called after each successful Update. */
  onSaved?: () => void
  onNoConsent?: () => void
}

/** One session: the label rail beside the Overview and Turns tabs (spec §7). */
export function SessionDetail({
  sessionId,
  refreshKey,
  tab,
  onTab,
  turns,
  onShowCalls,
  onBack,
  onSaved,
  onNoConsent
}: SessionDetailProps): React.JSX.Element {
  const { data, loading, failed, notFound, noConsent, retry, replace } = useSessionDetail(
    sessionId,
    refreshKey
  )
  const { requestLeave } = useLeaveGuard()
  const back = (): void => requestLeave(onBack)

  useEffect(() => {
    if (noConsent) onNoConsent?.()
  }, [noConsent, onNoConsent])

  if (!data) {
    return (
      <div className="flex flex-col">
        <BackButton to="Sessions" onClick={back} />
        {notFound ? (
          <Banner tone="info">
            This session is no longer stored. Retention or a database deletion may have removed it.
          </Banner>
        ) : failed ? (
          <Banner tone="error" action={<Button onClick={retry}>Try again</Button>}>
            The session could not be loaded. Choose Try again.
          </Banner>
        ) : (
          <p className="m-0 text-ink-muted" aria-busy={loading}>
            Loading the session
          </p>
        )}
      </div>
    )
  }
  return (
    <DetailBody
      key={data.sessionId}
      detail={data}
      refreshKey={refreshKey}
      tab={tab}
      onTab={onTab}
      turns={turns}
      onShowCalls={onShowCalls}
      onBack={back}
      onSaved={(d) => {
        replace(d)
        onSaved?.()
      }}
      onNoConsent={onNoConsent}
    />
  )
}

function DetailBody({
  detail,
  refreshKey,
  tab,
  onTab,
  turns,
  onShowCalls,
  onBack,
  onSaved,
  onNoConsent
}: {
  detail: Detail
  refreshKey: number
  tab: DetailTab
  onTab: (tab: DetailTab) => void
  turns: TurnsState
  onShowCalls: SessionDetailProps['onShowCalls']
  onBack: () => void
  onSaved: (detail: Detail) => void
  onNoConsent?: () => void
}): React.JSX.Element {
  const form = useLabelDraft(detail.labels)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  useUnsavedGuard(form.dirty.length > 0, form.discard)

  // Opening a session starts at its heading, as a page change does.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  async function update(): Promise<void> {
    if (saving || form.dirty.length === 0 || form.problem) return
    setSaving(true)
    setError(null)
    try {
      const r = await ipc.sessions.update(toUpdate(detail.sessionId, form.draft))
      if (r.ok) {
        onSaved(r.data)
        form.reset(r.data.labels)
        setSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
      } else if (r.error === 'busy') {
        setError('Cognivo is busy syncing. Your edits are kept. Choose Update again.')
      } else if (r.error === 'not_found') {
        setError('This session is no longer stored, so the edits cannot be saved.')
      } else {
        setError(UPDATE_FAILED)
        onNoConsent?.()
      }
    } catch {
      setError(UPDATE_FAILED)
    } finally {
      setSaving(false)
    }
  }

  const title =
    normalizeName(form.draft.title) ||
    sessionTitle({ title: detail.importedTitle, startedAt: detail.startedAt })
  const duration = detail.summary.durationMs.value

  return (
    <div className="flex flex-col">
      <BackButton to="Sessions" onClick={onBack} />
      <div className="grid grid-cols-[360px_minmax(0,1fr)] items-start gap-5 max-[1100px]:grid-cols-1">
        <LabelRail
          detail={detail}
          form={form}
          saving={saving}
          error={error}
          savedAt={savedAt}
          onUpdate={() => void update()}
          onDiscard={() => {
            form.discard()
            setError(null)
          }}
        />
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} className="m-0 text-lg font-bold">
            {title}
          </h1>
          <p className="mt-1.5 mb-3.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-muted">
            <span>
              {detail.startedAt
                ? `Started ${formatDateTime(detail.startedAt)}`
                : 'Start not recorded'}
            </span>
            {duration !== null ? <span>{formatDuration(duration)}</span> : null}
            {detail.cwd ? (
              <span>
                Folder <code>{detail.cwd}</code>
              </span>
            ) : null}
            {detail.gitBranch ? (
              <span>
                Branch <code>{detail.gitBranch}</code>
              </span>
            ) : null}
          </p>
          <Tabs label="Session views" idBase="session" tabs={TABS} value={tab} onChange={onTab} />
          {tab === 'overview' ? (
            <TabPanel idBase="session" id="overview">
              <OverviewTab detail={detail} onShowCalls={onShowCalls} />
            </TabPanel>
          ) : (
            <TabPanel idBase="session" id="turns">
              <TurnsTab sessionId={detail.sessionId} refreshKey={refreshKey} turns={turns} />
            </TabPanel>
          )}
        </div>
      </div>
    </div>
  )
}
