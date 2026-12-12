import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import type { DashboardSelection, ProjectDetail, ProjectDetailResult } from '@shared/ipc-contract'
import { Projects, useProjectsState, type ProjectSessionsFilter } from '@renderer/features/projects'
import {
  idleProjectDetail,
  installApi,
  projectDetail,
  projectPage,
  projectRow,
  projectSessionRow,
  unusedProjectDetail
} from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
  api.projects.list.mockResolvedValue({
    ok: true,
    data: projectPage({ rows: [projectRow(), projectRow({ name: 'web' })] })
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const NOW = Date.parse('2026-10-31T15:00:00.000Z')

interface HarnessProps {
  open?: string
  range?: DashboardSelection
  refreshKey?: number
  onRangeChange?: (r: DashboardSelection) => void
  onOpenSessions?: (f: ProjectSessionsFilter) => void
  onOpenSession?: (id: string) => void
  onNoConsent?: () => void
}

/** Projects with a project opened at mount. The app's <main> is focusable, as in AppShell. */
function Harness(props: HarnessProps): React.JSX.Element {
  const store = useProjectsState()
  const { openProjectByName } = store
  const open = props.open ?? 'payments-api'
  useEffect(() => openProjectByName(open), [open, openProjectByName])
  return (
    <main tabIndex={-1}>
      <Projects
        store={store}
        range={props.range ?? { range: '30d' }}
        onRangeChange={props.onRangeChange ?? (() => undefined)}
        period={<span>period control</span>}
        refreshKey={props.refreshKey ?? 0}
        now={NOW}
        enabled
        onRangeLoaded={() => undefined}
        onOpenSources={() => undefined}
        onOpenSessions={props.onOpenSessions ?? (() => undefined)}
        onOpenSession={props.onOpenSession ?? (() => undefined)}
        onNoConsent={props.onNoConsent}
      />
    </main>
  )
}

function serve(detail: ProjectDetail): void {
  api.projects.detail.mockResolvedValue({ ok: true, data: detail })
}

async function opened(
  props: HarnessProps = {},
  detail: ProjectDetail = projectDetail()
): Promise<ReturnType<typeof userEvent.setup>> {
  serve(detail)
  const user = userEvent.setup()
  render(<Harness {...props} />)
  await screen.findByRole('tablist', { name: 'Project views' })
  return user
}

const panel = (name: string): HTMLElement => screen.getByRole('region', { name })
const rowOf = (table: HTMLElement, text: string): HTMLElement =>
  within(table)
    .getAllByRole('row')
    .find((r) => within(r).queryAllByRole('cell')[0]?.textContent === text)!
const kpi = (label: string): HTMLElement =>
  screen.getByText(label, { selector: 'span' }).closest('div.rounded-panel') as HTMLElement

describe('Project detail: header, KPI strip and states', () => {
  it('requests the project for the shared range and focuses its heading', async () => {
    await opened()
    expect(api.projects.detail).toHaveBeenCalledWith({
      selection: { range: '30d' },
      project: 'payments-api'
    })
    const h1 = screen.getByRole('heading', { level: 1, name: 'payments-api' })
    expect(document.activeElement).toBe(h1)
    expect(screen.getByText('First activity Sep 3, 2026 · Last activity Oct 30, 2026')).toBeTruthy()
    expect(screen.getByRole('button', { name: '← Back to Projects' })).toBeTruthy()
  })

  it('shows the unknown folder in the meta line', async () => {
    await opened({}, projectDetail({ kind: 'unknown', name: 'Unknown' }))
    expect(screen.getByText(/^Unknown folder · First activity/)).toBeTruthy()
  })

  it('shows five KPI cards with their footnotes', async () => {
    await opened()
    expect(kpi('Cost').textContent).toContain('$12.34')
    expect(kpi('Cost').textContent).toContain('▲ 23% vs previous period · was $10.03')
    expect(kpi('Tokens').textContent).toContain('2.6M')
    expect(kpi('Tokens').textContent).toContain(
      'Input 1.2M · output 300k · cache read 900k · cache write 200k'
    )
    expect(kpi('Sessions').textContent).toContain('5')
    expect(kpi('Sessions').textContent).toContain('3 active days')
    expect(kpi('Avg rating').textContent).toContain('4.2 / 5')
    expect(kpi('Avg rating').textContent).toContain('3 of 5 sessions rated')
    expect(kpi('Cache hit rate').textContent).toContain('39.1%')
  })

  it('says why the change is hidden', async () => {
    const d = projectDetail()
    d.headline!.change = { value: null, previousMicroUsd: null, reason: 'all_time' }
    await opened({ range: { range: 'all' } }, d)
    expect(kpi('Cost').textContent).toContain(
      'Not compared. No earlier period to compare with All history.'
    )
  })

  it('names the responses left out of a partial cost', async () => {
    const d = projectDetail()
    d.headline!.cost = {
      microUsd: 12_340_000,
      label: 'estimated',
      reason: 'unpriced',
      unpricedCount: 2,
      incompleteCount: 0
    }
    d.byModel[1]!.cost = { ...d.headline!.cost, microUsd: 2_340_000 }
    await opened({}, d)
    expect(
      screen.getByText(
        'Partial cost: 2 responses use a model with no price and are left out. The real cost is higher.',
        { selector: 'p' }
      )
    ).toBeTruthy()
    const models = within(panel('Cost by model')).getByRole('table')
    expect(within(rowOf(models, 'claude-sonnet-4')).getByText('partial')).toBeTruthy()
  })

  it('shows Not available and the reason for a missing cost, never $0', async () => {
    const d = projectDetail()
    d.headline!.cost = {
      microUsd: null,
      label: 'estimated',
      reason: 'unpriced',
      unpricedCount: 4,
      incompleteCount: 0
    }
    d.headline!.avgCostPerSession = null
    await opened({}, d)
    expect(kpi('Cost').textContent).toContain('Not available')
    expect(kpi('Cost').textContent).toContain('Unpriced model')
    expect(kpi('Cost').textContent).not.toContain('$0')
  })

  it('shows "This project no longer exists" with a way back to the list', async () => {
    api.projects.detail.mockResolvedValue({ ok: false, error: 'not_found' })
    const user = userEvent.setup()
    render(<Harness />)
    expect(
      await screen.findByRole('heading', { name: 'This project no longer exists' })
    ).toBeTruthy()
    expect(screen.getByText('It was renamed or deleted in Settings → Labels.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Back to Projects' }))
    await screen.findByRole('table')
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Projects' }))
  })

  it('shows an unused project as kept in Labels, with no figures', async () => {
    serve(unusedProjectDetail())
    render(<Harness open="scratch" />)
    expect(
      await screen.findByRole('heading', { name: 'No sessions use this project yet' })
    ).toBeTruthy()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('offers to widen when the project has no usage in the period', async () => {
    serve(idleProjectDetail())
    const onRangeChange = vi.fn()
    const user = userEvent.setup()
    render(<Harness onRangeChange={onRangeChange} />)
    expect(await screen.findByText('No usage in this period.')).toBeTruthy()
    expect(screen.queryByRole('tablist')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Widen to All history' }))
    expect(onRangeChange).toHaveBeenCalledWith({ range: 'all' })
  })

  it('says no usage is recorded when the range is already All history', async () => {
    serve(idleProjectDetail())
    render(<Harness range={{ range: 'all' }} />)
    expect(await screen.findByText('No usage recorded yet.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Widen to All history' })).toBeNull()
  })

  it('shows loading, then an error with Try again', async () => {
    api.projects.detail.mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByText('Loading the project')).toBeTruthy()
    expect(
      await screen.findByText('The project could not be loaded. Choose Try again.')
    ).toBeTruthy()
    serve(projectDetail())
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('tablist', { name: 'Project views' })).toBeTruthy()
  })

  it('keeps the figures when a refresh fails', async () => {
    serve(projectDetail())
    const view = render(<Harness refreshKey={0} />)
    await screen.findByRole('tablist')
    api.projects.detail.mockRejectedValueOnce(new Error('boom'))
    view.rerender(<Harness refreshKey={1} />)
    expect(
      await screen.findByText('The latest figures could not be loaded. Choose Try again.')
    ).toBeTruthy()
    expect(screen.getByRole('tablist')).toBeTruthy()
  })

  it('reports missing consent', async () => {
    api.projects.detail.mockResolvedValue({ ok: false, error: 'no_consent' })
    const onNoConsent = vi.fn()
    render(<Harness onNoConsent={onNoConsent} />)
    expect(await screen.findByText('This project is hidden until consent is granted.')).toBeTruthy()
    expect(onNoConsent).toHaveBeenCalled()
  })

  it('refetches after a sync and when the range changes', async () => {
    serve(projectDetail())
    const view = render(<Harness />)
    await screen.findByRole('tablist')
    const calls = (): number => api.projects.detail.mock.calls.length
    const before = calls()
    view.rerender(<Harness refreshKey={1} />)
    await waitFor(() => expect(calls()).toBe(before + 1))
    view.rerender(<Harness refreshKey={1} range={{ range: '7d' }} />)
    await waitFor(() =>
      expect(api.projects.detail).toHaveBeenLastCalledWith({
        selection: { range: '7d' },
        project: 'payments-api'
      })
    )
  })

  it('ignores a late answer for another project', async () => {
    let resolveOld: (r: ProjectDetailResult) => void = () => undefined
    api.projects.detail.mockImplementation(({ project }: { project: string }) =>
      project === 'payments-api'
        ? new Promise<ProjectDetailResult>((r) => {
            resolveOld = r
          })
        : Promise.resolve({ ok: true, data: projectDetail({ name: 'web' }) })
    )
    const view = render(<Harness open="payments-api" />)
    view.rerender(<Harness open="web" />)
    await screen.findByRole('tablist')
    resolveOld({ ok: true, data: projectDetail({ name: 'payments-api', firstActivity: null }) })
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByRole('heading', { level: 1, name: 'web' })).toBeTruthy()
    expect(screen.getByText(/^First activity Sep 3, 2026/)).toBeTruthy()
  })
})

describe('Project detail: tabs', () => {
  it('has four tabs that switch with clicks and arrow keys, and keeps the tab after Back', async () => {
    const user = await opened()
    const tabs = within(screen.getByRole('tablist', { name: 'Project views' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Overview',
      'Breakdowns',
      'Sessions5',
      'Skills & subagents'
    ])
    expect(screen.getByRole('tabpanel').getAttribute('id')).toBe('project-detail-panel-overview')
    await user.click(screen.getByRole('tab', { name: 'Breakdowns' }))
    expect(screen.getByRole('region', { name: 'By task' })).toBeTruthy()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: /^Sessions/ }).getAttribute('aria-selected')).toBe(
      'true'
    )
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /^Sessions/ }))
    await user.keyboard('{End}')
    expect(screen.getByRole('region', { name: 'Skills' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '← Back to Projects' }))
    await screen.findByRole('table')
    await user.click(within(screen.getByRole('table')).getAllByRole('row')[1]!)
    await screen.findByRole('tablist')
    expect(
      screen.getByRole('tab', { name: 'Skills & subagents' }).getAttribute('aria-selected')
    ).toBe('true')
  })

  it('Overview: the cost chart with a legend, the model table and the efficiency figures', async () => {
    await opened()
    const chart = within(panel('Cost per day'))
    expect(chart.getByRole('figure', { name: 'Cost per day' })).toBeTruthy()
    expect(
      within(chart.getByRole('list', { name: 'Legend' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(['claude-opus-4', 'claude-sonnet-4'])
    const bars = chart.getAllByRole('img')
    expect(bars[0]!.getAttribute('aria-label')).toBe(
      'Oct 29: $7.00. claude-opus-4: $6.00; claude-sonnet-4: $1.00.'
    )
    expect(bars[1]!.getAttribute('aria-label')).toBe('Oct 30: Not available')

    const models = within(panel('Cost by model')).getByRole('table')
    const opus = within(rowOf(models, 'claude-opus-4')).getAllByRole('cell')
    expect(opus[1]!.textContent).toContain('$10.00')
    expect(opus[2]!.textContent).toContain('81.0%')
    expect(opus[3]!.textContent).toBe('1.8M')
    expect(opus[4]!.textContent).toBe('37.5%')
    expect(opus[5]!.textContent).toContain('$5.56')

    const eff = within(screen.getByRole('group', { name: 'Efficiency' }))
    expect(eff.getByText('Avg cost per session')).toBeTruthy()
    expect(eff.getByText('5.0%')).toBeTruthy()
    expect(eff.getByText('Cost per active hour')).toBeTruthy()
    expect(eff.getByText('Cost per 100 lines changed')).toBeTruthy()
    expect(eff.getByText('Active days')).toBeTruthy()
    expect(eff.queryByText('Cache hit rate')).toBeNull()
  })

  it('Overview: folds models after the third into Other models', async () => {
    const d = projectDetail()
    const extra = ['m3', 'm4', 'm5']
    d.costSeries = {
      models: ['claude-opus-4', 'claude-sonnet-4', ...extra],
      buckets: [
        { bucketStart: '2026-10-29T00:00:00.000Z', microUsd: 10, byModel: [4, 3, 2, 1, null] }
      ]
    }
    d.byModel = [
      ...d.byModel,
      ...extra.map((m, i) => ({
        ...d.byModel[1]!,
        model: m,
        cost: { ...d.byModel[1]!.cost, microUsd: 3 - i }
      }))
    ]
    await opened({}, d)
    const legend = within(within(panel('Cost per day')).getByRole('list', { name: 'Legend' }))
    expect(legend.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'claude-opus-4',
      'claude-sonnet-4',
      'm3',
      'Other models'
    ])
  })

  it('Overview: missing efficiency figures say why', async () => {
    const d = projectDetail()
    d.headline!.errorRate = { value: null, toolCalls: 0, errored: 0, reason: 'no_tool_calls' }
    d.headline!.costPerActiveHour = { microUsd: null, sessions: 0, reason: 'no_measure' }
    d.headline!.costPer100Lines = { microUsd: null, sessions: 0, reason: 'no_measure' }
    await opened({}, d)
    const eff = within(screen.getByRole('group', { name: 'Efficiency' }))
    expect(eff.getByText('No tool calls were made in this range.')).toBeTruthy()
    expect(eff.getByText('No session in this period has a measured time')).toBeTruthy()
    expect(eff.getByText('No session in this period has line counts')).toBeTruthy()
  })

  it('Overview: no chart when nothing in the period is priced', async () => {
    const d = projectDetail()
    d.costSeries = {
      models: [],
      buckets: [{ bucketStart: '2026-10-29T00:00:00.000Z', microUsd: null, byModel: [] }]
    }
    await opened({}, d)
    expect(within(panel('Cost per day')).getByText('No cost to chart')).toBeTruthy()
  })
})

describe('Project detail: breakdowns', () => {
  async function breakdowns(props: HarnessProps = {}, d?: ProjectDetail) {
    const user = await opened(props, d)
    await user.click(screen.getByRole('tab', { name: 'Breakdowns' }))
    return user
  }
  const table = (name: string): HTMLElement => within(panel(name)).getByRole('table')

  it('carries the add-up note on tasks and the multi-label note on task types and tags', async () => {
    await breakdowns()
    expect(
      within(panel('By task')).getByText(
        'Each session has at most one task, so these rows add up to the project total.'
      )
    ).toBeTruthy()
    expect(
      within(panel('By task type')).getByText(
        'A session can have several task types and counts in each, so these rows can add up to more than the project total.'
      )
    ).toBeTruthy()
    expect(
      within(panel('By tag')).getByText(
        'A session can have several tags and counts in each, so these rows can add up to more than the project total.'
      )
    ).toBeTruthy()
    expect(
      screen.getByText(
        'The None rows cannot be opened, because Sessions cannot filter on a missing value.'
      )
    ).toBeTruthy()
  })

  it('shows the None row last and it cannot be opened', async () => {
    const onOpenSessions = vi.fn()
    const user = await breakdowns({ onOpenSessions })
    const rows = within(table('By task')).getAllByRole('row')
    const none = rows[rows.length - 1]!
    expect(within(none).getAllByRole('cell')[0]!.textContent).toBe('None')
    expect(none.hasAttribute('data-openable')).toBe(false)
    expect(none.getAttribute('tabindex')).toBeNull()
    await user.click(within(none).getAllByRole('cell')[1]!)
    expect(onOpenSessions).not.toHaveBeenCalled()
    const jira = rowOf(table('By task'), 'JIRA-1')
    expect(jira.hasAttribute('data-openable')).toBe(true)
    expect(
      within(jira)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual([
      'JIRA-1',
      '3',
      expect.stringContaining('$9.00'),
      '1.9M',
      expect.stringContaining('4.0 / 5')
    ])
  })

  it('opens Sessions filtered to the project, the task and the period days', async () => {
    const onOpenSessions = vi.fn()
    const user = await breakdowns({ onOpenSessions })
    await user.click(within(rowOf(table('By task'), 'JIRA-1')).getAllByRole('cell')[1]!)
    expect(onOpenSessions).toHaveBeenCalledWith({
      search: '',
      models: [],
      rating: null,
      projects: ['payments-api'],
      tasks: ['JIRA-1'],
      taskTypes: [],
      tags: [],
      from: '2026-10-01',
      to: '2026-10-31'
    })
  })

  it('maps task type and tag rows to their filters, by Enter too', async () => {
    const onOpenSessions = vi.fn()
    const user = await breakdowns({ onOpenSessions })
    await user.click(rowOf(table('By task type'), 'Bug fix'))
    expect(onOpenSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        projects: ['payments-api'],
        taskTypes: ['Bug fix'],
        tasks: [],
        tags: []
      })
    )
    rowOf(table('By tag'), 'urgent').focus()
    await user.keyboard('{Enter}')
    expect(onOpenSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ tags: ['urgent'], taskTypes: [], tasks: [] })
    )
  })

  it('sends no dates for All history and the custom days for a custom range', async () => {
    const onOpenSessions = vi.fn()
    const user = await breakdowns(
      { onOpenSessions, range: { range: 'all' } },
      projectDetail({ range: { ...projectDetail().range, id: 'all' } })
    )
    await user.click(rowOf(table('By task'), 'JIRA-1'))
    expect(onOpenSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: null, to: null })
    )
    cleanup()
    const custom = projectDetail({
      range: {
        id: 'custom',
        fromIso: '2026-10-05T00:00:00.000Z',
        toIso: '2026-10-08T23:59:59.999Z',
        granularity: 'day',
        timeZone: 'UTC'
      }
    })
    const user2 = await breakdowns(
      { onOpenSessions, range: { range: 'custom', from: '2026-10-05', to: '2026-10-08' } },
      custom
    )
    await user2.click(rowOf(table('By task'), 'JIRA-1'))
    expect(onOpenSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: '2026-10-05', to: '2026-10-08' })
    )
  })

  it('cannot open rows of a project whose name is too long for the Sessions filter', async () => {
    const long = 'p'.repeat(201)
    await breakdowns({ open: long }, projectDetail({ name: long }))
    expect(rowOf(table('By task'), 'JIRA-1').hasAttribute('data-openable')).toBe(false)
    expect(screen.getByText("This project's name is too long to filter Sessions by.")).toBeTruthy()
  })
})

describe('Project detail: sessions', () => {
  it('opens the most expensive session by click and a listed session by Enter', async () => {
    const onOpenSession = vi.fn()
    const user = await opened({ onOpenSession })
    await user.click(screen.getByRole('tab', { name: /^Sessions/ }))
    const top = within(panel('Most expensive sessions')).getByRole('table')
    expect(within(top).getAllByRole('row')).toHaveLength(3)
    await user.click(rowOf(top, 'Fix the payment retry'))
    expect(onOpenSession).toHaveBeenLastCalledWith('ps-1')
    const all = within(panel('Sessions')).getByRole('table')
    const untitled = within(all).getAllByRole('row')[2]!
    expect(within(untitled).getAllByRole('cell')[0]!.textContent).toMatch(/^Untitled session · /)
    untitled.focus()
    await user.keyboard('{Enter}')
    expect(onOpenSession).toHaveBeenLastCalledWith('ps-2')
    const cells = within(rowOf(all, 'Fix the payment retry')).getAllByRole('cell')
    expect(cells.slice(2, 6).map((c) => c.textContent)).toEqual([
      'JIRA-1',
      'Bug fix',
      'urgent',
      '4 / 5'
    ])
  })

  it('shows the first 10 sessions, then all of them on request', async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      projectSessionRow({ sessionId: `s-${i}`, title: `Session ${i}` })
    )
    const user = await opened({}, projectDetail({ sessions: many }))
    await user.click(screen.getByRole('tab', { name: /^Sessions/ }))
    const all = (): HTMLElement => within(panel('Sessions')).getByRole('table')
    expect(within(all()).getAllByRole('row')).toHaveLength(11)
    await user.click(screen.getByRole('button', { name: 'Show all 12 sessions' }))
    expect(within(all()).getAllByRole('row')).toHaveLength(13)
    expect(screen.getByRole('button', { name: 'Show fewer' }).getAttribute('aria-expanded')).toBe(
      'true'
    )
  })
})

describe('Project detail: skills and subagents', () => {
  it('lists skills read-only, with the reason for a missing attributed cost', async () => {
    const user = await opened()
    await user.click(screen.getByRole('tab', { name: 'Skills & subagents' }))
    const skills = within(panel('Skills')).getByRole('table')
    for (const row of within(skills).getAllByRole('row').slice(1)) {
      expect(row.hasAttribute('data-openable')).toBe(false)
      expect(row.getAttribute('tabindex')).toBeNull()
    }
    const fd = within(rowOf(skills, 'frontend-design')).getAllByRole('cell')
    expect(fd[3]!.textContent).toContain('Not available')
    expect(fd[3]!.textContent).toContain('No responses attributed')
    expect(within(rowOf(skills, 'testing')).getAllByRole('cell')[3]!.textContent).toContain('$1.20')
    const subs = within(panel('Subagents')).getByRole('table')
    expect(rowOf(subs, 'Explore')).toBeTruthy()
    expect(rowOf(subs, 'Unknown type')).toBeTruthy()
  })

  it('says when no skill or subagent was used', async () => {
    const user = await opened({}, projectDetail({ skills: [], subagents: [] }))
    await user.click(screen.getByRole('tab', { name: 'Skills & subagents' }))
    expect(screen.getByText('No skills used')).toBeTruthy()
    expect(screen.getByText('No subagents ran')).toBeTruthy()
  })
})
