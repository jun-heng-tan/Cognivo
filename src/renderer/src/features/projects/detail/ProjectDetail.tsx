import { useEffect, type ReactNode } from 'react'
import type { DashboardSelection, ProjectDetail as Detail } from '@shared/ipc-contract'
import { PageHeader } from '@renderer/components/layout/PageHeader'
import { BackButton } from '@renderer/components/ui/BackButton'
import { Banner } from '@renderer/components/ui/Banner'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { Panel } from '@renderer/components/ui/Panel'
import { TabPanel, Tabs, type TabItem } from '@renderer/components/ui/Tabs'
import { Toast } from '@renderer/components/ui/Toast'
import { formatDate } from '@renderer/lib/format'
import { partialText } from '../cells'
import { isPartial } from '../rows'
import { useProjectDetail } from '../useProjectDetail'
import { useProjectExport } from '../useProjectExport'
import type { ProjectDetailTab } from '../useProjectsState'
import { BreakdownsTab } from './BreakdownsTab'
import { KpiStrip } from './KpiStrip'
import { OverviewTab } from './OverviewTab'
import { SessionsTab } from './SessionsTab'
import { sessionsFilterFor, type BreakdownKind, type ProjectSessionsFilter } from './sessionsFilter'
import { ToolingTab } from './ToolingTab'

const ID_BASE = 'project-detail'

export interface ProjectDetailProps {
  name: string
  range: DashboardSelection
  /** Sets the shared range (Widen to All history). */
  onRangeChange: (range: DashboardSelection) => void
  /** The shell's PeriodControl, shared with the Overview and the list. */
  period: ReactNode
  /** Bumped by the caller when a sync finishes. */
  refreshKey: number
  /** Page actions, for example the SyncButton. */
  actions?: ReactNode
  tab: ProjectDetailTab
  onTab: (tab: ProjectDetailTab) => void
  onBack: () => void
  /** Opens the Sessions list with these filters (PD9). */
  onOpenSessions: (filter: ProjectSessionsFilter) => void
  /** Opens one session's detail. */
  onOpenSession: (sessionId: string) => void
  /** Called when main reports that consent is missing. */
  onNoConsent?: () => void
}

/** "Unknown folder · First activity Oct 3, 2026 · Last activity Oct 30, 2026". */
function metaLine(d: Detail): string | undefined {
  const parts: string[] = []
  if (d.kind === 'unknown') parts.push('Unknown folder')
  if (d.firstActivity) parts.push(`First activity ${formatDate(d.firstActivity)}`)
  if (d.lastActivity) parts.push(`Last activity ${formatDate(d.lastActivity)}`)
  return parts.length ? parts.join(' · ') : undefined
}

/** One project for the shared range: headline figures and four tabs. Read-only. */
export function ProjectDetail({
  name,
  range,
  onRangeChange,
  period,
  refreshKey,
  actions,
  tab,
  onTab,
  onBack,
  onOpenSessions,
  onOpenSession,
  onNoConsent
}: ProjectDetailProps): React.JSX.Element {
  const { data, loading, failed, noConsent, notFound, retry } = useProjectDetail(
    range,
    name,
    refreshKey
  )

  // Opening moves focus to the project's heading, as a page change does.
  useEffect(() => {
    document.querySelector<HTMLElement>('main h1')?.focus()
  }, [name])

  useEffect(() => {
    if (noConsent) onNoConsent?.()
  }, [noConsent, onNoConsent])

  const exporter = useProjectExport({
    savedTitle: `Exported sessions of “${name}”`,
    onNoConsent,
    // The project was renamed or deleted: reload so the page says it no longer exists.
    onNotFound: retry
  })
  // Only offered when the project has usage in the range (OD14: no dead control).
  const canExport = !notFound && data !== null && data.headline !== null

  const header = (
    <>
      <BackButton to="Projects" onClick={onBack} />
      <PageHeader title={name} description={data ? metaLine(data) : undefined} actions={actions}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {period}
          {canExport ? (
            <Button
              onClick={() => exporter.run({ kind: 'detail', selection: range, project: name })}
              disabled={exporter.exporting}
              aria-busy={exporter.exporting}
            >
              Export CSV
            </Button>
          ) : null}
        </div>
      </PageHeader>
      {exporter.failed ? (
        <Banner tone="error">The CSV could not be saved. Choose Export CSV to try again.</Banner>
      ) : null}
      <Toast message={exporter.toast} onDismiss={exporter.dismissToast} />
    </>
  )

  const tryAgain = (
    <Button onClick={retry} disabled={loading}>
      Try again
    </Button>
  )

  let body: ReactNode
  if (notFound) {
    body = (
      <Panel>
        <EmptyState
          title="This project no longer exists"
          action={<Button onClick={onBack}>Back to Projects</Button>}
        >
          It was renamed or deleted in Settings → Labels.
        </EmptyState>
      </Panel>
    )
  } else if (!data) {
    if (noConsent)
      body = <Banner tone="info">This project is hidden until consent is granted.</Banner>
    else if (failed)
      body = (
        <Banner tone="error" action={tryAgain}>
          The project could not be loaded. Choose Try again.
        </Banner>
      )
    else
      body = (
        <p className="m-0 text-ink-muted" aria-busy="true">
          Loading the project
        </p>
      )
  } else if (data.kind === 'unused') {
    body = (
      <Panel>
        <EmptyState title="No sessions use this project yet">
          It was added in Settings → Labels. Set it as the project of a session in Sessions to see
          its cost and activity here.
        </EmptyState>
      </Panel>
    )
  } else if (data.headline === null) {
    body =
      range.range === 'all' ? (
        <Banner tone="info">
          <b>No usage recorded yet.</b> This project&apos;s sessions have no responses with usage.
        </Banner>
      ) : (
        <Banner
          tone="info"
          action={
            <Button onClick={() => onRangeChange({ range: 'all' })}>Widen to All history</Button>
          }
        >
          <b>No usage in this period.</b> This project has sessions, but none in the period you
          chose.
        </Banner>
      )
  } else {
    const h = data.headline
    const open = (kind: BreakdownKind, value: string): void =>
      onOpenSessions(sessionsFilterFor(data.name, kind, value, data.range))
    const tabs: TabItem<ProjectDetailTab>[] = [
      { id: 'overview', label: 'Overview' },
      { id: 'breakdowns', label: 'Breakdowns' },
      { id: 'sessions', label: 'Sessions', count: h.sessions },
      { id: 'tooling', label: 'Skills & subagents' }
    ]
    body = (
      <div className="flex flex-col gap-4" aria-busy={loading}>
        {failed ? (
          <Banner tone="error" action={tryAgain}>
            The latest figures could not be loaded. Choose Try again.
          </Banner>
        ) : null}
        <KpiStrip headline={h} />
        {isPartial(h.cost) ? (
          <p className="m-0 text-sm text-ink-muted">{partialText(h.cost)}</p>
        ) : null}
        <div>
          <Tabs label="Project views" tabs={tabs} value={tab} onChange={onTab} idBase={ID_BASE} />
          <TabPanel idBase={ID_BASE} id={tab}>
            {tab === 'overview' ? <OverviewTab data={data} /> : null}
            {tab === 'breakdowns' ? <BreakdownsTab data={data} onOpen={open} /> : null}
            {tab === 'sessions' ? <SessionsTab data={data} onOpenSession={onOpenSession} /> : null}
            {tab === 'tooling' ? <ToolingTab data={data} /> : null}
          </TabPanel>
        </div>
      </div>
    )
  }

  return (
    <>
      {header}
      {body}
    </>
  )
}
