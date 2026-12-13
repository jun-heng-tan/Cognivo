import { useCallback, useEffect, useRef, useState } from 'react'
import type { DashboardData, DashboardRangeInfo, DashboardSelection } from '@shared/ipc-contract'
import { AppShell } from '../components/layout/AppShell'
import { PageHeader } from '../components/layout/PageHeader'
import { Sidebar } from '../components/layout/Sidebar'
import { useThrottledText } from '../components/layout/useThrottledText'
import { Banner } from '../components/ui/Banner'
import { Button } from '../components/ui/Button'
import { SyncButton } from '../components/ui/SyncButton'
import { ConsentModal, ConsentNotice } from '../features/consent'
import { ConsentProvider, useConsent } from './providers/ConsentProvider'
import { Dashboard } from '../features/dashboard'
import { Projects, useProjectsState, type ProjectSessionsFilter } from '../features/projects'
import { Sessions, useSessionsState } from '../features/sessions'
import { DataPrivacy } from '../features/settings/data-privacy'
import { Diagnostics } from '../features/settings/diagnostics'
import { Labels } from '../features/settings/labels'
import { Pricing } from '../features/settings/pricing'
import { SourcesSync } from '../features/settings/sources-sync'
import { todayYmd, toYmd, type Ymd } from '../lib/dates'
import { formatRelative } from '../lib/format'
import { ipc } from '../data/ipc'
import { useImportRun } from '../data/useImportRun'
import { DEFAULT_ROUTE, NAV_GROUPS, isRoute, type Route } from './nav'
import { LeaveGuardProvider, useLeaveGuard } from './providers/LeaveGuard'
import { PeriodControl } from './PeriodControl'
import { loadRange, saveRange } from './ranges'

const STATUS_THROTTLE_MS = 10_000

/** The signed-in app: sidebar, page header with sync and range, and the current page. */
export function Shell(): React.JSX.Element {
  return (
    <ConsentProvider>
      <LeaveGuardProvider>
        <ShellFrame />
      </LeaveGuardProvider>
    </ConsentProvider>
  )
}

function ShellFrame(): React.JSX.Element {
  const consent = useConsent()
  const [route, setRoute] = useState<Route>(DEFAULT_ROUTE)
  const [range, setRange] = useState<DashboardSelection>(loadRange)
  const [refreshKey, setRefreshKey] = useState(0)
  const [span, setSpan] = useState<DashboardData['range'] | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const run = useImportRun(true, () => setRefreshKey((k) => k + 1))
  const [resumeSetup, setResumeSetup] = useState(false)
  const [earliest, setEarliest] = useState<Ymd | null>(null)
  // Owned here so the Sessions list keeps its filters, sort, search and page across pages.
  const sessions = useSessionsState()
  // Owned here too, so the Projects list keeps its sort and search across pages (the range is shared).
  const projects = useProjectsState()
  // Every page change asks first, so unsaved edits on a session are never lost silently.
  // Going to any page from the sidebar closes an open session detail.
  const { requestLeave } = useLeaveGuard()
  const { closeSession, setSelected, update: updateSessions, openSession } = sessions
  const { closeProject } = projects
  const navigate = useCallback(
    (to: Route) =>
      requestLeave(() => {
        closeSession()
        closeProject()
        if (to !== 'sessions') setSelected([])
        setRoute(to)
      }),
    [requestLeave, closeSession, closeProject, setSelected]
  )
  // From a project's breakdown row: Sessions filtered to that project and value (PD9).
  const openSessionsFiltered = useCallback(
    (filter: ProjectSessionsFilter) =>
      requestLeave(() => {
        closeSession()
        closeProject()
        updateSessions(filter)
        setRoute('sessions')
      }),
    [requestLeave, closeSession, closeProject, updateSessions]
  )
  // From a project's session row: that session's detail. Not navigate(), which closes the session.
  const openSessionFromProject = useCallback(
    (sessionId: string) =>
      requestLeave(() => {
        closeProject()
        setSelected([])
        openSession(sessionId)
        setRoute('sessions')
      }),
    [requestLeave, closeProject, setSelected, openSession]
  )
  // Overview and Projects share the range: either page reports the span main resolved for it.
  const onRangeLoaded = useCallback((r: DashboardRangeInfo) => {
    setSpan(r)
    // All history starts at the first recorded hour: remember it so the calendar can stop there.
    if (r.id === 'all' && r.fromIso) setEarliest(toYmd(new Date(r.fromIso)))
  }, [])
  const onLoaded = useCallback((d: DashboardData) => onRangeLoaded(d.range), [onRangeLoaded])
  const changeRange = useCallback((r: DashboardSelection) => {
    setRange(r)
    saveRange(r)
  }, [])

  // Setup or a re-grant can change the sync state in main without a start() from here.
  const { refresh } = run
  useEffect(() => {
    if (consent.granted) refresh()
  }, [consent.granted, refresh])

  // Consent was granted but the app closed before source setup finished: resume at setup. Checked
  // once, at launch, so a Grant from the pop-up (including a policy re-consent) never triggers it.
  const launchChecked = useRef(false)
  useEffect(() => {
    if (!consent.state || launchChecked.current) return
    launchChecked.current = true
    if (!consent.granted) return
    void Promise.resolve()
      .then(() => ipc.sources.list())
      .then((r) => {
        if (r.ok && r.sources.length === 0) setResumeSetup(true)
      })
      .catch(() => undefined)
  }, [consent.state, consent.granted])

  // After navigating, move focus to the new page's heading so keyboard and screen-reader users
  // start at the top of the page. Not on first render.
  const firstRoute = useRef(true)
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false
      return
    }
    document.querySelector<HTMLElement>('main h1')?.focus()
  }, [route])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  const status = run.status
  const recalculating = status?.state === 'running' && status.job === 'recalculate'
  const running = status?.state === 'running' && !recalculating
  const p = status?.progress
  const lastSynced = status?.lastSyncedAt ?? null
  const statusText = recalculating
    ? 'Recalculating costs…'
    : running && p && p.filesTotal > 0
      ? `Syncing ${p.filesDone} of ${p.filesTotal} files`
      : lastSynced
        ? `Last synced ${formatRelative(lastSynced, now)}`
        : 'Not synced yet'
  const shownStatus = useThrottledText(statusText, STATUS_THROTTLE_MS)
  const syncButton = (
    <SyncButton
      running={running}
      disabled={recalculating}
      onSync={run.start}
      statusText={shownStatus}
      statusTone={status?.state === 'done' ? 'ok' : 'neutral'}
    />
  )
  const refreshConsent = consent.refresh
  const onNoConsent = useCallback(() => void refreshConsent(), [refreshConsent])

  const periodControl = (
    <PeriodControl
      value={range}
      onChange={changeRange}
      today={todayYmd(now)}
      earliest={earliest}
      span={span}
    />
  )

  const sidebar = (
    <Sidebar
      brand="Cognivo"
      groups={NAV_GROUPS}
      currentId={route}
      onNavigate={(id) => {
        if (isRoute(id)) navigate(id)
      }}
      footer={`Runs only on this computer. ${
        lastSynced ? `Last read ${formatRelative(lastSynced, now)}.` : 'Nothing read yet.'
      }`}
    />
  )
  const firstRun = consent.state?.status === 'not_granted' && consent.state.grantedAt === null
  const resume =
    resumeSetup && consent.granted ? (
      <ConsentModal
        initialStep="setup"
        skipSetup
        onGrant={async () => undefined}
        onFinish={() => setResumeSetup(false)}
      />
    ) : null
  const regrantedBanner = consent.regranted ? (
    <Banner tone="info" action={<Button onClick={consent.clearRegranted}>Dismiss</Button>}>
      Consent restored. Your data is visible again.
    </Banner>
  ) : null
  if (route !== 'overview') {
    return (
      <AppShell sidebar={sidebar}>
        <div className="flex flex-col gap-4">
          {regrantedBanner}
          <ConsentNotice
            showMoreInfo={route !== 'data-privacy'}
            onOpenDataPrivacy={() => navigate('data-privacy')}
          />
          {route === 'sessions' ? (
            <Sessions
              store={sessions}
              refreshKey={refreshKey}
              actions={syncButton}
              enabled={consent.granted}
              canSync={!recalculating}
              onSync={run.start}
              onNoConsent={onNoConsent}
            />
          ) : null}
          {route === 'projects' ? (
            <Projects
              store={projects}
              range={range}
              onRangeChange={changeRange}
              period={periodControl}
              refreshKey={refreshKey}
              now={now}
              actions={syncButton}
              enabled={consent.granted}
              onRangeLoaded={onRangeLoaded}
              onOpenSources={() => navigate('sources-sync')}
              onOpenSessions={openSessionsFiltered}
              onOpenSession={openSessionFromProject}
              onNoConsent={onNoConsent}
            />
          ) : null}
          {route === 'labels' ? (
            <Labels refreshKey={refreshKey} onLabelChange={sessions.applyLabelChange} />
          ) : null}
          {route === 'data-privacy' ? <DataPrivacy run={run} refreshKey={refreshKey} /> : null}
          {route === 'sources-sync' ? <SourcesSync run={run} refreshKey={refreshKey} /> : null}
          {route === 'pricing' ? <Pricing run={run} refreshKey={refreshKey} /> : null}
          {route === 'diagnostics' ? <Diagnostics /> : null}
        </div>
        {resume}
      </AppShell>
    )
  }

  return (
    <AppShell sidebar={sidebar}>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Overview"
          description="Where your spend went, and whether it was worth it."
          actions={syncButton}
        >
          {periodControl}
        </PageHeader>
        {regrantedBanner}
        {running && lastSynced === null ? (
          <p className="text-sm text-ink-muted">
            Reading your history now. This may take a few minutes. You can leave this page; the sync
            keeps running.
          </p>
        ) : null}
        {status?.state === 'error' ? (
          <Banner tone="error">
            The last sync did not finish{status.error ? ` (${status.error})` : ''}. Choose Sync now
            to try again.
          </Banner>
        ) : null}
        {status?.state === 'cancelled' ? (
          <Banner tone="info">Sync paused. Choose Sync now to resume where it stopped.</Banner>
        ) : null}
        {run.startProblem ? (
          <Banner
            tone="caution"
            action={
              run.startProblemCode === 'no_sources' ? (
                <Button onClick={() => navigate('sources-sync')}>Open Sources &amp; sync</Button>
              ) : undefined
            }
          >
            {run.startProblem}
          </Banner>
        ) : null}
        {consent.granted ? (
          <Dashboard
            range={range}
            refreshKey={refreshKey}
            canSync={!recalculating}
            onOpenPricing={() => navigate('pricing')}
            onSync={run.start}
            onLoaded={onLoaded}
            lastSyncedAt={lastSynced}
            now={now}
            onNoConsent={() => void consent.refresh()}
          />
        ) : consent.state && consent.notNow ? (
          <ConsentNotice showMoreInfo onOpenDataPrivacy={() => navigate('data-privacy')} />
        ) : null}
      </div>
      {consent.state && !consent.granted && !consent.notNow ? (
        <ConsentModal
          onGrant={consent.grant}
          onFinish={consent.finishGrant}
          skipSetup={consent.state.status === 'outdated'}
          firstRun={firstRun}
          onNotNow={consent.dismissLaunchPrompt}
          onQuit={firstRun ? () => void ipc.appQuit().catch(() => undefined) : undefined}
        />
      ) : null}
      {resume}
    </AppShell>
  )
}
