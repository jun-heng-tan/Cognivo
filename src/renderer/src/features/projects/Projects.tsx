import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { DashboardRangeInfo, DashboardSelection } from '@shared/ipc-contract'
import { PageHeader } from '../../components/layout/PageHeader'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { Toast } from '../../components/ui/Toast'
import { ProjectDetail } from './detail/ProjectDetail'
import type { ProjectSessionsFilter } from './detail/sessionsFilter'
import { ProjectList } from './ProjectList'
import { filterProjects, hasUsage, sortProjects } from './rows'
import { useProjectExport } from './useProjectExport'
import { useProjectList } from './useProjectList'
import type { ProjectsStore } from './useProjectsState'

export interface ProjectsProps {
  store: ProjectsStore
  range: DashboardSelection
  /** Sets the shared range (Widen to All history). */
  onRangeChange: (range: DashboardSelection) => void
  /** The shell's PeriodControl, shared with the Overview. */
  period: ReactNode
  /** Bumped by the caller when a sync finishes. */
  refreshKey: number
  now: number
  /** Page actions, for example the SyncButton. */
  actions?: ReactNode
  /** False until consent is granted: the list is not requested. */
  enabled: boolean
  /** The span main resolved, for the PeriodControl and the calendar's first day. */
  onRangeLoaded: (range: DashboardRangeInfo) => void
  onOpenSources: () => void
  /** Opens the Sessions list filtered to a project and a task, task type or tag (PD9). */
  onOpenSessions: (filter: ProjectSessionsFilter) => void
  /** Opens one session's detail. */
  onOpenSession: (sessionId: string) => void
  /** Called when main reports that consent is missing. */
  onNoConsent?: () => void
}

/** The Projects list (one row per project for the shared range) and, when one is open, its detail. */
export function Projects({
  store,
  range,
  onRangeChange,
  period,
  refreshKey,
  now,
  actions,
  enabled,
  onRangeLoaded,
  onOpenSources,
  onOpenSessions,
  onOpenSession,
  onNoConsent
}: ProjectsProps): React.JSX.Element {
  const {
    sort,
    setSort,
    search,
    setSearch,
    openProject,
    openProjectByName,
    closeProject,
    detailTab,
    setDetailTab
  } = store
  const { data, loading, failed, noConsent, retry } = useProjectList(range, refreshKey, enabled)

  useEffect(() => {
    if (data) onRangeLoaded(data.range)
  }, [data, onRangeLoaded])

  useEffect(() => {
    if (noConsent) onNoConsent?.()
  }, [noConsent, onNoConsent])

  // Back from a project returns focus to the list heading.
  const wasOpen = useRef(openProject !== null)
  useEffect(() => {
    if (wasOpen.current && openProject === null)
      document.querySelector<HTMLElement>('main h1')?.focus()
    wasOpen.current = openProject !== null
  }, [openProject])

  const rows = useMemo(
    () => (data ? sortProjects(filterProjects(data.rows, search), sort) : []),
    [data, search, sort]
  )
  const exporter = useProjectExport({ savedTitle: 'Exported projects', onNoConsent })

  if (enabled && openProject !== null)
    return (
      <ProjectDetail
        name={openProject}
        range={range}
        onRangeChange={onRangeChange}
        period={period}
        refreshKey={refreshKey}
        actions={actions}
        tab={detailTab}
        onTab={setDetailTab}
        onBack={closeProject}
        onOpenSessions={onOpenSessions}
        onOpenSession={onOpenSession}
        onNoConsent={onNoConsent}
      />
    )

  // Only offered when there is a row to export (OD14: no dead control).
  const canExport = data !== null && data.hasSessions && rows.length > 0
  const header = (
    <PageHeader
      title="Projects"
      description="Where the money and time went on each project, and whether it was worth it."
      actions={actions}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {period}
        {canExport ? (
          <Button
            onClick={() => exporter.run({ kind: 'list', selection: range, search })}
            disabled={exporter.exporting}
            aria-busy={exporter.exporting}
          >
            Export CSV
          </Button>
        ) : null}
      </div>
    </PageHeader>
  )
  if (!enabled) return header

  const tryAgain = (
    <Button onClick={retry} disabled={loading}>
      Try again
    </Button>
  )

  let body: ReactNode
  if (!data) {
    if (noConsent)
      body = <Banner tone="info">Your projects are hidden until consent is granted.</Banner>
    else if (failed)
      body = (
        <Banner tone="error" action={tryAgain}>
          The projects could not be loaded. Choose Try again.
        </Banner>
      )
    else
      body = (
        <p className="m-0 text-ink-muted" aria-busy="true">
          Loading your projects
        </p>
      )
  } else if (!data.hasSessions) {
    body = (
      <EmptyState
        title="No sessions yet"
        action={<Button onClick={onOpenSources}>Open Sources &amp; sync</Button>}
      >
        Projects appear here once Cognivo has read your Claude Code sessions, with the cost, tokens
        and activity of each.
      </EmptyState>
    )
  } else {
    const noneInRange = !data.rows.some(hasUsage)
    body = (
      <>
        {failed ? (
          <Banner tone="error" action={tryAgain}>
            The latest figures could not be loaded. Choose Try again.
          </Banner>
        ) : null}
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            aria-label="Search projects"
            placeholder="Search project name"
            className="min-h-(--control-height) min-w-[240px] flex-1 rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
            value={search}
            maxLength={200}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {noneInRange ? (
          range.range === 'all' ? (
            <Banner tone="info">
              <b>No usage recorded yet.</b> Your sessions have no responses with usage.
            </Banner>
          ) : (
            <Banner
              tone="info"
              action={
                <Button onClick={() => onRangeChange({ range: 'all' })}>
                  Widen to All history
                </Button>
              }
            >
              <b>No usage in this period.</b> Your projects have sessions, but none in the period
              you chose.
            </Banner>
          )
        ) : null}
        {rows.length === 0 ? (
          <div className="rounded-panel border border-rule bg-panel px-4 py-3">
            <EmptyState
              title={`No project matches “${search.trim()}”`}
              headingLevel={3}
              action={<Button onClick={() => setSearch('')}>Clear search</Button>}
            >
              Change or clear the search to see your projects.
            </EmptyState>
          </div>
        ) : (
          <div aria-busy={loading}>
            <ProjectList
              rows={rows}
              sort={sort}
              onSortChange={setSort}
              onOpen={openProjectByName}
              now={now}
            />
          </div>
        )}
        <p className="m-0 text-sm text-ink-muted">
          Cost per project equals Spend by project on the Overview for the same period. A project
          with no usage in the period shows dashes.
        </p>
      </>
    )
  }

  return (
    <>
      {header}
      {exporter.failed ? (
        <Banner tone="error">The CSV could not be saved. Choose Export CSV to try again.</Banner>
      ) : null}
      {body}
      <Toast message={exporter.toast} onDismiss={exporter.dismissToast} />
    </>
  )
}
